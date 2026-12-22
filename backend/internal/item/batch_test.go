package item

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/activity"
	"tuolino/internal/recipe"
)

// batchFixture has a readable recipe "Lasagne" next to the list.
type batchFixture struct {
	fixture
	recipeID uuid.UUID
}

func newBatchFixture() batchFixture {
	f := batchFixture{fixture: newFixture(), recipeID: uuid.New()}
	f.repo.recipes = map[uuid.UUID]recipe.Source{
		f.recipeID: {ID: f.recipeID, SharedTitle: ptr("Lasagne")},
	}
	return f
}

// flour stores the item "Mehl 500 g" with all clocks at minute 0.
func (f batchFixture) flour(t *testing.T) Item {
	t.Helper()
	it, err := f.svc.Create(context.Background(), f.member, f.listID,
		NewItem{ID: uuid.New(), Name: "Mehl", Quantity: ptr(500.0), Unit: ptr(UnitGram)}, f.clock(t, 0, "anna"))
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	f.pub.reset()
	f.repo.activities, f.repo.historyRecords = nil, nil
	return it
}

// raise is the update "Mehl 500 g + 200 g = 700 g" with its fallback.
func raise(itemID uuid.UUID) BatchUpdate {
	return BatchUpdate{
		ItemID: itemID, Quantity: 700, Unit: ptr(UnitGram),
		Fallback: NewItem{ID: uuid.New(), Name: "Mehl", Quantity: ptr(200.0), Unit: ptr(UnitGram)},
	}
}

// add sends the batch as the member and fails the test on an error.
func (f batchFixture) add(t *testing.T, b Batch, clock HLC) BatchResult {
	t.Helper()
	got, err := f.svc.AddBatch(context.Background(), f.member, f.listID, b, clock)
	if err != nil {
		t.Fatalf("AddBatch() error = %v", err)
	}
	return got
}

// change edits an item as the member and fails the test on an error.
func (f batchFixture) change(t *testing.T, itemID uuid.UUID, c Change, clock HLC) Item {
	t.Helper()
	it, err := f.svc.Update(context.Background(), f.member, itemID, c, clock)
	if err != nil {
		t.Fatalf("Update() error = %v", err)
	}
	return it
}

// requireAmount checks quantity and unit of an item.
func requireAmount(t *testing.T, it Item, quantity float64, unit *Unit) {
	t.Helper()
	if !equalPtr(it.Quantity, &quantity) || !equalPtr(it.Unit, unit) {
		t.Errorf("amount of %q = %s, want %s", it.Name, amountText(it.Quantity, it.Unit), amountText(&quantity, unit))
	}
}

func amountText(q *float64, u *Unit) string {
	out := "none"
	if q != nil {
		out = fmt.Sprint(*q)
	}
	if u != nil {
		out += " " + string(*u)
	}
	return out
}

// requireNothingHappened checks that no event, activity or history was
// written since the last reset.
func (f batchFixture) requireNothingHappened(t *testing.T) {
	t.Helper()
	if len(f.pub.calls) != 0 || len(f.repo.activities) != 0 || len(f.repo.historyUses) != 0 {
		t.Errorf("events %v, %d activities, %d history writes; want none",
			f.pub.calls, len(f.repo.activities), len(f.repo.historyUses))
	}
}

func TestService_AddBatch(t *testing.T) {
	ctx := context.Background()

	t.Run("creates and raises items with one event, one activity and one use each", func(t *testing.T) {
		f := newBatchFixture()
		flour := f.flour(t)
		eggs := NewItem{ID: uuid.New(), Name: "  Eier ", Quantity: ptr(3.0), Unit: ptr(UnitPiece), Note: ptr(" Bio ")}
		salt := NewItem{ID: uuid.New(), Name: "Salz"}
		c := f.clock(t, 5, "ben")

		got := f.add(t, Batch{RecipeID: f.recipeID, Creates: []NewItem{eggs, salt}, Updates: []BatchUpdate{raise(flour.ID)}}, c)

		if len(got.Items) != 3 || got.Items[0].ID != eggs.ID || got.Items[1].ID != salt.ID || got.Items[2].ID != flour.ID || len(got.Deleted) != 0 {
			t.Fatalf("AddBatch() = %+v, want eggs, salt and flour", got)
		}
		storedEggs, storedSalt, storedFlour := got.Items[0], got.Items[1], got.Items[2]
		if storedEggs.Name != "Eier" || !equalPtr(storedEggs.Note, ptr("Bio")) || storedEggs.ListID != f.listID ||
			!equalPtr(storedEggs.CreatedBy, &f.member) || storedSalt.Quantity != nil {
			t.Errorf("new items = %+v, %+v", storedEggs, storedSalt)
		}
		requireAmount(t, storedEggs, 3, ptr(UnitPiece))
		for _, field := range []Field{FieldName, FieldQuantity, FieldUnit, FieldNote, FieldChecked, FieldList, FieldSortKey} {
			if storedEggs.Clocks[field] != c {
				t.Errorf("clock of %s = %q, want %q", field, storedEggs.Clocks[field], c)
			}
		}
		// Only new items get the recipe; the flour keeps its origin (none).
		if !equalPtr(storedEggs.RecipeID, &f.recipeID) || !equalPtr(storedSalt.RecipeID, &f.recipeID) || storedFlour.RecipeID != nil {
			t.Errorf("recipes = %v, %v, %v", storedEggs.RecipeID, storedSalt.RecipeID, storedFlour.RecipeID)
		}
		requireAmount(t, storedFlour, 700, ptr(UnitGram))
		if storedFlour.Clocks[FieldQuantity] != c || storedFlour.Clocks[FieldUnit] != c || storedFlour.Clocks[FieldNote] != flour.Clocks[FieldNote] ||
			!equalPtr(storedFlour.UpdatedBy, &f.member) || !storedFlour.UpdatedAt.Equal(serverNow) {
			t.Errorf("flour = %+v", storedFlour)
		}

		if !slices.Equal(f.pub.calls, []string{"ItemsChanged", "ActivityCreated:recipeAdded"}) {
			t.Fatalf("published %v", f.pub.calls)
		}
		if ev := f.pub.changed[0]; ev.groupID != fakeGroupID || ev.actor != f.member || !reflect.DeepEqual(ev.items, got.Items) {
			t.Errorf("event = %+v, want the three items", ev)
		}
		if len(f.repo.activities) != 1 {
			t.Fatalf("%d activities, want 1", len(f.repo.activities))
		}
		entry := f.repo.activities[0]
		wantDetail := &activity.Detail{Count: ptr(3), RecipeID: &f.recipeID, RecipeName: ptr("Lasagne"), BatchClock: ptr(string(c))}
		if entry.Kind != activity.KindRecipeAdded || entry.GroupID != fakeGroupID || entry.ListID != f.listID ||
			!equalPtr(entry.ActorID, &f.member) || entry.ItemName != nil || entry.ListName != nil || !reflect.DeepEqual(entry.Detail, wantDetail) {
			t.Errorf("activity = %+v, detail %+v", entry, entry.Detail)
		}
		if len(f.repo.historyUses) != 1 || !slices.Equal(f.repo.historyUses[0].Names, []string{"Eier", "Salz", "Mehl"}) ||
			f.repo.historyUses[0].GroupID != fakeGroupID || !f.repo.historyUses[0].UsedAt.Equal(serverNow) {
			t.Errorf("history = %+v", f.repo.historyUses)
		}
		if len(f.repo.historyRecords)+len(f.repo.historyUpdates) != 0 {
			t.Error("a batch must not remember quantities")
		}
	})

	t.Run("an item that is not open on the list any more gets the fallback", func(t *testing.T) {
		for _, tc := range []struct {
			name string
			// prepare changes the flour after the client read it and
			// returns the ID the batch names.
			prepare func(t *testing.T, f batchFixture, flour Item) uuid.UUID
			// answered is what the answer has besides the fallback.
			wantItems, wantDeleted int
		}{
			{"deleted", func(t *testing.T, f batchFixture, flour Item) uuid.UUID {
				if _, err := f.svc.Delete(ctx, f.member, flour.ID); err != nil {
					t.Fatal(err)
				}
				return flour.ID
			}, 0, 1},
			{"checked", func(t *testing.T, f batchFixture, flour Item) uuid.UUID {
				f.change(t, flour.ID, Change{Checked: Some(true)}, f.clock(t, 9, "ben"))
				return flour.ID
			}, 1, 0},
			{"moved", func(t *testing.T, f batchFixture, flour Item) uuid.UUID {
				f.lists.access[f.otherID][f.member] = true
				f.change(t, flour.ID, Change{ListID: Some(f.otherID)}, f.clock(t, 9, "ben"))
				return flour.ID
			}, 1, 0},
			{"unknown", func(*testing.T, batchFixture, Item) uuid.UUID { return uuid.New() }, 0, 0},
			{"in another household", func(t *testing.T, f batchFixture, _ Item) uuid.UUID {
				f.lists.groups[f.otherID] = uuid.New()
				foreign := Item{ID: uuid.New(), ListID: f.otherID, Name: "Fremd", Clocks: Clocks{}}
				f.repo.items[foreign.ID] = foreign
				return foreign.ID
			}, 0, 0},
		} {
			t.Run(tc.name, func(t *testing.T) {
				f := newBatchFixture()
				id := tc.prepare(t, f, f.flour(t))
				before := f.repo.items[id]
				u := raise(id)

				got := f.add(t, Batch{RecipeID: f.recipeID, Updates: []BatchUpdate{u}}, f.clock(t, 5, "anna"))

				if len(got.Items) != 1+tc.wantItems || len(got.Deleted) != tc.wantDeleted {
					t.Fatalf("AddBatch() = %+v, want the fallback, %d more items and %d deleted", got, tc.wantItems, tc.wantDeleted)
				}
				fallback := got.Items[len(got.Items)-1]
				if fallback.ID != u.Fallback.ID || fallback.ListID != f.listID || !equalPtr(fallback.RecipeID, &f.recipeID) {
					t.Errorf("fallback = %+v", fallback)
				}
				requireAmount(t, fallback, 200, ptr(UnitGram))
				if !reflect.DeepEqual(f.repo.items[id], before) {
					t.Errorf("the named item changed: %+v, before %+v", f.repo.items[id], before)
				}
			})
		}
	})

	t.Run("quantity and unit only win together, and a loser gets no fallback", func(t *testing.T) {
		for _, tc := range []struct {
			name  string
			later Change
			// check also checks the item, which must not bring the fallback.
			check bool
			want  float64
			unit  Unit
		}{
			{name: "quantity changed later", later: Change{Quantity: Some(ptr(900.0))}, want: 900, unit: UnitGram},
			{name: "unit changed later", later: Change{Unit: Some(ptr(UnitKilogram))}, want: 500, unit: UnitKilogram},
			{name: "both changed later, then checked", later: Change{Quantity: Some(ptr(2.0)), Unit: Some(ptr(UnitKilogram))}, check: true, want: 2, unit: UnitKilogram},
		} {
			t.Run(tc.name, func(t *testing.T) {
				f := newBatchFixture()
				flour := f.flour(t)
				if tc.check {
					tc.later.Checked = Some(true)
				}
				before := f.change(t, flour.ID, tc.later, f.clock(t, 9, "ben"))
				f.pub.reset()
				f.repo.activities = nil
				u := raise(flour.ID)
				u.Note = &NoteChange{To: ptr("200 g für Lasagne")}

				got := f.add(t, Batch{RecipeID: f.recipeID, Updates: []BatchUpdate{u}}, f.clock(t, 5, "anna"))

				if len(got.Items) != 1 || !reflect.DeepEqual(got.Items[0], before) {
					t.Fatalf("AddBatch() = %+v, want only the unchanged flour", got)
				}
				requireAmount(t, got.Items[0], tc.want, &tc.unit)
				f.requireNothingHappened(t)
			})
		}
	})

	t.Run("an update without a unit removes the unit", func(t *testing.T) {
		f := newBatchFixture()
		flour := f.flour(t)
		u := raise(flour.ID)
		u.Unit = nil
		got := f.add(t, Batch{RecipeID: f.recipeID, Updates: []BatchUpdate{u}}, f.clock(t, 5, "anna"))
		requireAmount(t, got.Items[0], 700, nil)
	})

	t.Run("items without a sort key follow the end of the list in the order of the batch", func(t *testing.T) {
		f := newBatchFixture()
		f.createKeyed(t, f.listID, "Milch", "a5")
		keyed := NewItem{ID: uuid.New(), Name: "B", SortKey: Some("a8")}
		early := NewItem{ID: uuid.New(), Name: "D", SortKey: Some("a1")}
		gone := raise(uuid.New())

		got := f.add(t, Batch{RecipeID: f.recipeID, Creates: []NewItem{
			{ID: uuid.New(), Name: "A"}, keyed, {ID: uuid.New(), Name: "C"}, early, {ID: uuid.New(), Name: "E"},
		}, Updates: []BatchUpdate{gone}}, f.clock(t, 5, "anna"))

		var keys []string
		for _, it := range got.Items {
			keys = append(keys, it.SortKey)
		}
		if want := []string{"a6", "a8", "a9", "a1", "aA", "aB"}; !slices.Equal(keys, want) {
			t.Errorf("sort keys = %v, want %v", keys, want)
		}
	})

	t.Run("a full list order refuses the whole batch", func(t *testing.T) {
		f := newBatchFixture()
		f.putKeyed(f.listID, "dzzzz")
		_, err := f.svc.AddBatch(ctx, f.member, f.listID, Batch{RecipeID: f.recipeID, Creates: []NewItem{
			{ID: uuid.New(), Name: "A", SortKey: Some("a1")}, {ID: uuid.New(), Name: "B"},
		}}, f.clock(t, 5, "anna"))
		if !errors.Is(err, ErrListOrderFull) {
			t.Errorf("AddBatch() error = %v, want %v", err, ErrListOrderFull)
		}
		if len(f.repo.items) != 1 {
			t.Errorf("%d items stored, want only the one from before", len(f.repo.items))
		}
		f.requireNothingHappened(t)
	})

	t.Run("an archived list takes a batch", func(t *testing.T) {
		f := newBatchFixture()
		f.lists.archived[f.listID] = true
		if got := f.add(t, Batch{RecipeID: f.recipeID, Creates: []NewItem{{ID: uuid.New(), Name: "Eier"}}}, f.clock(t, 5, "anna")); len(got.Items) != 1 {
			t.Errorf("AddBatch() = %+v, want one item", got)
		}
	})
}

func TestService_AddBatch_note(t *testing.T) {
	share := ptr("200 g für Lasagne")
	for _, tc := range []struct {
		name string
		// stored is the note at minute 0, later one written at laterAt.
		stored, later *string
		laterAt       int
		change        *NoteChange
		want          *string
		// clockMoves says whether the note takes the clock of the batch.
		clockMoves bool
	}{
		{name: "no note before", change: &NoteChange{To: share}, want: share, clockMoves: true},
		{name: "after the note the client saw", stored: ptr("Type 405"),
			change: &NoteChange{From: ptr("Type 405"), To: ptr("Type 405 · 200 g für Lasagne")},
			want:   ptr("Type 405 · 200 g für Lasagne"), clockMoves: true},
		{name: "spaces around it do not matter", stored: ptr("Type 405"),
			change: &NoteChange{From: ptr(" Type 405 "), To: ptr(" neu ")}, want: ptr("neu"), clockMoves: true},
		{name: "blank is the same as none", change: &NoteChange{From: ptr("  "), To: share}, want: share, clockMoves: true},
		{name: "left out", stored: ptr("Type 405"), want: ptr("Type 405")},
		{name: "an older note the client has not seen stays", later: ptr("bitte Bio"), laterAt: 3,
			change: &NoteChange{To: share}, want: ptr("bitte Bio")},
		{name: "a note the client saw but that is gone stays gone", stored: ptr("Type 405"), later: nil, laterAt: 3,
			change: &NoteChange{From: ptr("Type 405"), To: share}, want: nil},
		{name: "a newer note stays, even with the same text", stored: ptr("Type 405"), later: ptr("Type 405"), laterAt: 9,
			change: &NoteChange{From: ptr("Type 405"), To: share}, want: ptr("Type 405")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newBatchFixture()
			flour := f.flour(t)
			if tc.stored != nil {
				f.change(t, flour.ID, Change{Note: Some(tc.stored)}, f.clock(t, 1, "anna"))
			}
			if tc.laterAt != 0 {
				f.change(t, flour.ID, Change{Note: Some(tc.later)}, f.clock(t, tc.laterAt, "ben"))
			}
			before := f.repo.items[flour.ID]
			u := raise(flour.ID)
			u.Note = tc.change
			c := f.clock(t, 5, "anna")

			got := f.add(t, Batch{RecipeID: f.recipeID, Updates: []BatchUpdate{u}}, c).Items[0]

			// The amount wins in every case; only the note differs.
			requireAmount(t, got, 700, ptr(UnitGram))
			if !equalPtr(got.Note, tc.want) {
				t.Errorf("note = %v, want %v", noteText(got.Note), noteText(tc.want))
			}
			wantClock := before.Clocks[FieldNote]
			if tc.clockMoves {
				wantClock = c
			}
			if got.Clocks[FieldNote] != wantClock {
				t.Errorf("clock of the note = %q, want %q", got.Clocks[FieldNote], wantClock)
			}
		})
	}

	t.Run("the fallback does not get the note", func(t *testing.T) {
		f := newBatchFixture()
		u := raise(uuid.New())
		u.Note = &NoteChange{To: share}
		got := f.add(t, Batch{RecipeID: f.recipeID, Updates: []BatchUpdate{u}}, f.clock(t, 5, "anna"))
		if got.Items[0].Note != nil {
			t.Errorf("note of the fallback = %q, want none", *got.Items[0].Note)
		}
	})
}

func noteText(note *string) string {
	if note == nil {
		return "none"
	}
	return *note
}

// TestService_AddBatch_repeat sends the same batch twice, with something
// happening in between. The second time must not store, tell or count
// anything, whatever happened.
func TestService_AddBatch_repeat(t *testing.T) {
	ctx := context.Background()
	moveAway := func(t *testing.T, f batchFixture, id uuid.UUID) {
		f.lists.access[f.otherID][f.member] = true
		f.change(t, id, Change{ListID: Some(f.otherID)}, f.clock(t, 8, "ben"))
	}
	between := []struct {
		name string
		do   func(t *testing.T, f batchFixture, id uuid.UUID)
	}{
		{"nothing", func(*testing.T, batchFixture, uuid.UUID) {}},
		{"deleted", func(t *testing.T, f batchFixture, id uuid.UUID) {
			if _, err := f.svc.Delete(ctx, f.member, id); err != nil {
				t.Fatal(err)
			}
		}},
		{"checked", func(t *testing.T, f batchFixture, id uuid.UUID) {
			f.change(t, id, Change{Checked: Some(true)}, f.clock(t, 8, "ben"))
		}},
		{"checked and unchecked", func(t *testing.T, f batchFixture, id uuid.UUID) {
			f.change(t, id, Change{Checked: Some(true)}, f.clock(t, 8, "ben"))
			f.change(t, id, Change{Checked: Some(false)}, f.clock(t, 9, "ben"))
		}},
		{"moved", moveAway},
		{"another note", func(t *testing.T, f batchFixture, id uuid.UUID) {
			f.change(t, id, Change{Note: Some(ptr("bitte Bio"))}, f.clock(t, 8, "ben"))
		}},
	}
	batches := []struct {
		name string
		// make returns the batch and the item that changes in between.
		make func(t *testing.T, f batchFixture) (Batch, uuid.UUID)
	}{
		{"only creates", func(_ *testing.T, f batchFixture) (Batch, uuid.UUID) {
			n := NewItem{ID: uuid.New(), Name: "Eier"}
			return Batch{RecipeID: f.recipeID, Creates: []NewItem{n}}, n.ID
		}},
		{"only updates", func(t *testing.T, f batchFixture) (Batch, uuid.UUID) {
			u := raise(f.flour(t).ID)
			u.Note = &NoteChange{To: ptr("200 g für Lasagne")}
			return Batch{RecipeID: f.recipeID, Updates: []BatchUpdate{u}}, u.ItemID
		}},
		{"an update that took the fallback", func(_ *testing.T, f batchFixture) (Batch, uuid.UUID) {
			u := raise(uuid.New())
			return Batch{RecipeID: f.recipeID, Updates: []BatchUpdate{u}}, u.Fallback.ID
		}},
		{"both", func(t *testing.T, f batchFixture) (Batch, uuid.UUID) {
			u := raise(f.flour(t).ID)
			return Batch{RecipeID: f.recipeID, Creates: []NewItem{{ID: uuid.New(), Name: "Eier"}}, Updates: []BatchUpdate{u}}, u.ItemID
		}},
	}
	clocks := []struct {
		name    string
		minutes int
	}{
		{"", 5},
		// 3 hours ahead of the server, which replaces it by its own time.
		{", device clock far ahead", 60 + 180},
	}

	for _, b := range batches {
		for _, c := range clocks {
			for _, tc := range between {
				t.Run(b.name+c.name+", in between: "+tc.name, func(t *testing.T) {
					f := newBatchFixture()
					batch, id := b.make(t, f)
					clock := f.clock(t, c.minutes, "anna")
					first := f.add(t, batch, clock)
					// The server time has moved on when the batch arrives again.
					f.svc.now = func() time.Time { return serverNow.Add(time.Hour) }
					tc.do(t, f, id)
					f.pub.reset()
					f.repo.activities, f.repo.historyUses = nil, nil
					stored := maps.Clone(f.repo.items)

					second := f.add(t, batch, clock)

					if !reflect.DeepEqual(f.repo.items, stored) {
						t.Errorf("the repeat changed the items:\n%+v\nbefore\n%+v", f.repo.items, stored)
					}
					f.requireNothingHappened(t)
					// The same items, in the state of today.
					named := append(idsOf(second.Items), idsOf(second.Deleted)...)
					slices.SortFunc(named, func(a, b uuid.UUID) int { return strings.Compare(a.String(), b.String()) })
					if !slices.Equal(named, idsOf(first.Items)) {
						t.Errorf("the repeat names %v, the first answer %v", named, idsOf(first.Items))
					}
					if tc.name == "deleted" && len(second.Deleted) != 1 {
						t.Errorf("deleted = %+v, want one tombstone", second.Deleted)
					}
					for _, it := range second.Items {
						if !reflect.DeepEqual(it, stored[it.ID]) {
							t.Errorf("answered %+v, stored %+v", it, stored[it.ID])
						}
					}
				})
			}
		}
	}

	// Recognising a repeat must not swallow a new batch, however similar.
	for _, tc := range []struct {
		name string
		// minutes and counter make the clock of the second batch; the first
		// one has 240 and 0.
		minutes int
		counter uint16
		node    string
	}{
		{"the next batch of the same millisecond", 240, 1, "anna"},
		{"a later batch", 241, 0, "anna"},
		{"another device at the same moment", 240, 0, "ben"},
	} {
		t.Run("not a repeat: "+tc.name, func(t *testing.T) {
			f := newBatchFixture()
			flour := f.flour(t)
			f.add(t, Batch{RecipeID: f.recipeID, Updates: []BatchUpdate{raise(flour.ID)}}, f.clock(t, 240, "anna"))
			// Somebody takes the recipe's share back, so the second batch
			// asks for the same total again.
			f.svc.now = func() time.Time { return serverNow.Add(time.Minute) }
			f.change(t, flour.ID, Change{Quantity: Some(ptr(500.0))}, mustHLC(t, serverNow.Add(time.Minute), 0, "clara"))
			f.svc.now = func() time.Time { return serverNow.Add(2 * time.Minute) }

			got := f.add(t, Batch{RecipeID: f.recipeID, Updates: []BatchUpdate{raise(flour.ID)}},
				mustHLC(t, at.Add(time.Duration(tc.minutes)*time.Minute), tc.counter, tc.node))
			requireAmount(t, got.Items[0], 700, ptr(UnitGram))
			if len(f.repo.batches) != 2 {
				t.Errorf("%d batches recorded, want 2", len(f.repo.batches))
			}
		})
	}

	// Without a change there is no entry, so the next attempt is a first one.
	// Nothing can double: the batch is stored once at most.
	t.Run("a batch that changed nothing is stored when it wins later, but only once", func(t *testing.T) {
		f := newBatchFixture()
		flour := f.flour(t)
		// Ben's clock is a little ahead of the server, which is allowed.
		f.change(t, flour.ID, Change{Quantity: Some(ptr(900.0))}, mustHLC(t, serverNow.Add(4*time.Minute), 0, "ben"))
		f.pub.reset()
		f.repo.activities = nil
		batch, clock := Batch{RecipeID: f.recipeID, Updates: []BatchUpdate{raise(flour.ID)}}, f.clock(t, 240, "anna")

		requireAmount(t, f.add(t, batch, clock).Items[0], 900, ptr(UnitGram))
		f.requireNothingHappened(t)
		if len(f.repo.batches) != 0 {
			t.Errorf("%d batches recorded, want none", len(f.repo.batches))
		}
		for i := range 3 {
			f.svc.now = func() time.Time { return serverNow.Add(time.Duration(10*(i+1)) * time.Minute) }
			requireAmount(t, f.add(t, batch, clock).Items[0], 700, ptr(UnitGram))
		}
		if len(f.repo.activities) != 1 || len(f.pub.changed) != 1 || len(f.repo.historyUses) != 1 {
			t.Errorf("%d activities, %d events, %d history writes; want one each", len(f.repo.activities), len(f.pub.changed), len(f.repo.historyUses))
		}
	})
}

func TestService_AddBatch_recipe(t *testing.T) {
	t.Run("a recipe not everyone may read is named by its ID only", func(t *testing.T) {
		f := newBatchFixture()
		f.repo.recipes[f.recipeID] = recipe.Source{ID: f.recipeID}
		got := f.add(t, Batch{RecipeID: f.recipeID, Creates: []NewItem{{ID: uuid.New(), Name: "Eier"}}}, f.clock(t, 5, "anna"))
		if !equalPtr(got.Items[0].RecipeID, &f.recipeID) {
			t.Errorf("RecipeID = %v, want %v", got.Items[0].RecipeID, f.recipeID)
		}
		if d := f.repo.activities[0].Detail; !equalPtr(d.Count, ptr(1)) || !equalPtr(d.RecipeID, &f.recipeID) || d.RecipeName != nil {
			t.Errorf("detail = %+v, want no name", d)
		}
	})

	t.Run("a recipe the actor may not read leaves no reference at all", func(t *testing.T) {
		f := newBatchFixture()
		got := f.add(t, Batch{RecipeID: uuid.New(), Creates: []NewItem{{ID: uuid.New(), Name: "Eier"}}}, f.clock(t, 5, "anna"))
		if len(got.Items) != 1 || got.Items[0].RecipeID != nil {
			t.Errorf("AddBatch() = %+v, want one item without a recipe", got)
		}
		if d := f.repo.activities[0].Detail; !equalPtr(d.Count, ptr(1)) || d.RecipeID != nil || d.RecipeName != nil {
			t.Errorf("detail = %+v, want only the count", d)
		}
	})
}

func TestService_AddBatch_refuses(t *testing.T) {
	ctx := context.Background()
	creates := func(n int) []NewItem {
		out := make([]NewItem, n)
		for i := range out {
			out[i] = NewItem{ID: uuid.New(), Name: fmt.Sprintf("Zutat %d", i)}
		}
		return out
	}
	twice := uuid.New()
	long := strings.Repeat("ü", MaxNoteLength+1)
	with := func(change func(u *BatchUpdate)) []BatchUpdate {
		u := raise(uuid.New())
		change(&u)
		return []BatchUpdate{u}
	}

	for _, tc := range []struct {
		name  string
		batch Batch
		want  error
	}{
		{"no entry", Batch{}, ErrInvalidBatch},
		{"101 creates", Batch{Creates: creates(101)}, ErrInvalidBatch},
		{"100 creates and an update", Batch{Creates: creates(100), Updates: []BatchUpdate{raise(uuid.New())}}, ErrInvalidBatch},
		{"a new ID twice", Batch{Creates: []NewItem{{ID: twice, Name: "A"}, {ID: twice, Name: "B"}}}, ErrInvalidBatch},
		{"an item updated twice", Batch{Updates: []BatchUpdate{raise(twice), raise(twice)}}, ErrInvalidBatch},
		{"a fallback with the ID of a create", Batch{Creates: []NewItem{{ID: twice, Name: "A"}},
			Updates: with(func(u *BatchUpdate) { u.Fallback.ID = twice })}, ErrInvalidBatch},
		{"a fallback with the ID of its item", Batch{Updates: with(func(u *BatchUpdate) { u.Fallback.ID = u.ItemID })}, ErrInvalidBatch},
		{"no ID", Batch{Creates: []NewItem{{Name: "A"}}}, ErrInvalidID},
		{"no item ID", Batch{Updates: with(func(u *BatchUpdate) { u.ItemID = uuid.Nil })}, ErrInvalidID},
		{"no fallback", Batch{Updates: with(func(u *BatchUpdate) { u.Fallback = NewItem{} })}, ErrInvalidID},
		{"empty name", Batch{Creates: append(creates(3), NewItem{ID: uuid.New(), Name: " "})}, ErrInvalidName},
		{"quantity of a create", Batch{Creates: []NewItem{{ID: uuid.New(), Name: "A", Quantity: ptr(-1.0)}}}, ErrInvalidQuantity},
		{"quantity 0", Batch{Updates: with(func(u *BatchUpdate) { u.Quantity = 0 })}, ErrInvalidQuantity},
		{"quantity too large", Batch{Updates: with(func(u *BatchUpdate) { u.Quantity = MaxQuantity + 1 })}, ErrInvalidQuantity},
		{"unit", Batch{Updates: with(func(u *BatchUpdate) { u.Unit = ptr(Unit("tbsp")) })}, ErrInvalidUnit},
		{"note too long", Batch{Updates: with(func(u *BatchUpdate) { u.Note = &NoteChange{To: &long} })}, ErrInvalidNote},
		{"name of a fallback", Batch{Updates: with(func(u *BatchUpdate) { u.Fallback.Name = "" })}, ErrInvalidName},
		{"sort key", Batch{Creates: []NewItem{{ID: uuid.New(), Name: "A", SortKey: Some("!")}}}, ErrInvalidSortKey},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newBatchFixture()
			_, err := f.svc.AddBatch(ctx, f.member, f.listID, tc.batch, f.clock(t, 5, "anna"))
			if !errors.Is(err, tc.want) {
				t.Errorf("AddBatch() error = %v, want %v", err, tc.want)
			}
			if len(f.repo.items) != 0 {
				t.Errorf("%d items stored, want none", len(f.repo.items))
			}
			f.requireNothingHappened(t)
		})
	}

	t.Run("100 entries are fine", func(t *testing.T) {
		f := newBatchFixture()
		got := f.add(t, Batch{Creates: creates(99), Updates: []BatchUpdate{raise(uuid.New())}}, f.clock(t, 5, "anna"))
		if len(got.Items) != 100 || len(f.pub.changed) != 1 || len(f.repo.activities) != 1 {
			t.Errorf("%d items, %d events, %d activities; want 100, 1 and 1", len(got.Items), len(f.pub.changed), len(f.repo.activities))
		}
	})

	t.Run("an invalid clock", func(t *testing.T) {
		f := newBatchFixture()
		if _, err := f.svc.AddBatch(ctx, f.member, f.listID, Batch{Creates: creates(1)}, "gestern"); !errors.Is(err, ErrInvalidHLC) {
			t.Errorf("AddBatch() error = %v, want %v", err, ErrInvalidHLC)
		}
	})

	t.Run("an outsider sees no list, even with an invalid batch", func(t *testing.T) {
		f := newBatchFixture()
		if _, err := f.svc.AddBatch(ctx, f.outsider, f.listID, Batch{}, "gestern"); !errors.Is(err, ErrListNotFound) {
			t.Errorf("AddBatch() error = %v, want %v", err, ErrListNotFound)
		}
	})

	t.Run("a list deleted after the access check", func(t *testing.T) {
		f := newBatchFixture()
		f.repo.goneLists = map[uuid.UUID]bool{f.listID: true}
		if _, err := f.svc.AddBatch(ctx, f.member, f.listID, Batch{Creates: creates(1)}, f.clock(t, 5, "anna")); !errors.Is(err, ErrListNotFound) {
			t.Errorf("AddBatch() error = %v, want %v", err, ErrListNotFound)
		}
		f.requireNothingHappened(t)
	})

	t.Run("a new ID that belongs to another household stores nothing", func(t *testing.T) {
		f := newBatchFixture()
		f.lists.groups[f.otherID] = uuid.New()
		foreign := Item{ID: uuid.New(), ListID: f.otherID, Name: "Fremd"}
		f.repo.items[foreign.ID] = foreign
		batch := Batch{Creates: append(creates(2), NewItem{ID: foreign.ID, Name: "Eier"})}
		if _, err := f.svc.AddBatch(ctx, f.member, f.listID, batch, f.clock(t, 5, "anna")); !errors.Is(err, ErrIDTaken) {
			t.Errorf("AddBatch() error = %v, want %v", err, ErrIDTaken)
		}
		if len(f.repo.items) != 1 {
			t.Errorf("%d items stored, want only the foreign one", len(f.repo.items))
		}
		f.requireNothingHappened(t)
	})

	t.Run("a failure anywhere stores and tells nothing", func(t *testing.T) {
		for name, fail := range map[string]func(r *fakeRepo){
			"activity": func(r *fakeRepo) { r.failActivity = true },
			"history":  func(r *fakeRepo) { r.failHistory = true },
			"commit":   func(r *fakeRepo) { r.failCommit = true },
		} {
			t.Run(name, func(t *testing.T) {
				f := newBatchFixture()
				flour := f.flour(t)
				fail(f.repo)
				batch := Batch{RecipeID: f.recipeID, Creates: creates(2), Updates: []BatchUpdate{raise(flour.ID)}}
				if _, err := f.svc.AddBatch(ctx, f.member, f.listID, batch, f.clock(t, 5, "anna")); !errors.Is(err, errRepo) {
					t.Errorf("AddBatch() error = %v, want %v", err, errRepo)
				}
				if len(f.repo.items) != 1 || !reflect.DeepEqual(f.repo.items[flour.ID], flour) {
					t.Errorf("stored %+v, want only the unchanged flour", f.repo.items)
				}
				f.requireNothingHappened(t)
			})
		}
	})
}
