package item

import (
	"context"
	"testing"
	"time"
)

// Changes of a phone that runs 10 minutes ahead (#564), through the service
// into a real database: every way in which a change to an item is merged.
func TestClockFarAhead_database(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), batchTimeout)
	defer cancel()
	anna, ben := newTestUser(t, d.pool, "anna"), newTestUser(t, d.pool, "ben")
	now := time.Now().Truncate(time.Millisecond)
	svc := d.at(now)
	// Anna's phone is 10 minutes ahead, Ben's 4 minutes, which is allowed.
	annas := func(minutes int) HLC {
		return mustHLC(t, now.Add(time.Duration(10+minutes)*time.Minute), 0, "anna")
	}
	bens := mustHLC(t, now.Add(4*time.Minute), 0, "ben")
	aboveBens := mustHLC(t, now.Add(4*time.Minute), 1, "anna")

	t.Run("an item and its later change, sent together", func(t *testing.T) {
		_, listID := d.household(t, anna)
		it, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Eier", Quantity: ptr(6.0)}, annas(-6))
		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		// The clock of the creation is within the limit and stored as it is.
		// These two are above it, and the server time is below what is stored.
		for i, quantity := range []float64{10, 12} {
			if it, err = svc.Update(ctx, anna, it.ID, Change{Quantity: Some(&quantity)}, annas(i)); err != nil {
				t.Fatalf("Update() error = %v", err)
			}
			requireAmount(t, it, quantity, nil)
		}
		stored, err := d.repo.Get(ctx, it.ID)
		if err != nil {
			t.Fatal(err)
		}
		requireAmount(t, stored, 12, nil)
		if want := mustHLC(t, now.Add(4*time.Minute), 2, "anna"); stored.Clocks[FieldQuantity] != want {
			t.Errorf("clock = %q, want %q", stored.Clocks[FieldQuantity], want)
		}
	})

	t.Run("a move without a sort key goes to the end, over a newer reorder", func(t *testing.T) {
		groupID, listID := d.household(t, anna, ben)
		target, err := d.lists.Create(ctx, anna, groupID, "Drogerie", "")
		if err != nil {
			t.Fatal(err)
		}
		last := d.create(t, anna, target.ID, "Seife")
		it := d.create(t, anna, listID, "Eier")
		if _, err := svc.Update(ctx, ben, it.ID, Change{SortKey: Some("Zz")}, bens); err != nil {
			t.Fatal(err)
		}

		got, err := svc.Update(ctx, anna, it.ID, Change{ListID: Some(target.ID)}, annas(0))

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if got.ListID != target.ID || got.SortKey <= last.SortKey || got.Clocks[FieldSortKey] != aboveBens {
			t.Errorf("Update() = list %s, key %q, clock %q; want the end of the target list with %q",
				got.ListID, got.SortKey, got.Clocks[FieldSortKey], aboveBens)
		}
		// The list had no newer change, so its clock is the server time.
		if want := mustHLC(t, now, 0, "anna"); got.Clocks[FieldList] != want {
			t.Errorf("listId clock = %q, want %q", got.Clocks[FieldList], want)
		}
	})

	t.Run("a batch raises an amount and its note", func(t *testing.T) {
		_, listID := d.household(t, anna, ben)
		flour := d.create(t, anna, listID, "Mehl")
		if _, err := svc.Update(ctx, ben, flour.ID,
			Change{Quantity: Some(ptr(600.0)), Unit: Some(ptr(UnitGram)), Note: Some(ptr("Bio"))}, bens); err != nil {
			t.Fatal(err)
		}
		u := raiseTo(t, flour, 800)
		u.Note = &NoteChange{From: ptr("Bio"), To: ptr("Bio, 200 g für Pizza")}

		got, err := svc.AddBatch(ctx, anna, listID, Batch{Updates: []BatchUpdate{u}}, annas(0))

		if err != nil || len(got.Items) != 1 {
			t.Fatalf("AddBatch() = %+v, %v; want only the flour", got, err)
		}
		it := got.Items[0]
		requireAmount(t, it, 800, ptr(UnitGram))
		if it.Note == nil || *it.Note != "Bio, 200 g für Pizza" {
			t.Errorf("note = %s", noteText(it.Note))
		}
		for _, field := range []Field{FieldQuantity, FieldUnit, FieldNote} {
			if it.Clocks[field] != aboveBens {
				t.Errorf("clock of %s = %q, want %q", field, it.Clocks[field], aboveBens)
			}
		}
	})

	t.Run("sent again it changes no value and writes no activity", func(t *testing.T) {
		groupID, listID := d.household(t, anna)
		it := d.create(t, anna, listID, "Eier")
		change := Change{Quantity: Some(ptr(700.0)), Checked: Some(true)}
		first, err := svc.Update(ctx, anna, it.ID, change, annas(0))
		if err != nil {
			t.Fatal(err)
		}
		entries := func() int {
			return d.count(t, `SELECT count(*) FROM activity_entries WHERE group_id = $1`, groupID)
		}
		before := entries()

		again, err := d.at(now.Add(time.Minute)).Update(ctx, anna, it.ID, change, annas(0))

		if err != nil || !again.Checked || again.Clocks[FieldQuantity] <= first.Clocks[FieldQuantity] {
			t.Errorf("Update() again = %+v, %v; want the same state with a later clock", again, err)
		}
		requireAmount(t, again, 700, ptr(UnitGram))
		if after := entries(); after != before {
			t.Errorf("%d activity entries, want still %d", after, before)
		}
	})
}
