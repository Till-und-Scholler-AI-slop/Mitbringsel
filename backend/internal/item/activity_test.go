package item

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/activity"
)

func TestServiceRecordsActivity(t *testing.T) {
	ctx := context.Background()

	t.Run("create logs added and retry logs nothing", func(t *testing.T) {
		f := newFixture()
		id := uuid.New()
		c := mustHLC(t, at, 0, "a")

		if _, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: id, Name: "Milch"}, c); err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		// Idempotent retry with same ID in same list writes no second entry.
		if _, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: id, Name: "Milch"}, c); err != nil {
			t.Fatalf("Create() retry error = %v", err)
		}

		if len(f.repo.activities) != 1 {
			t.Fatalf("activities = %d, want 1", len(f.repo.activities))
		}
		got := f.repo.activities[0]
		if got.Kind != activity.KindAdded || got.GroupID != fakeGroupID || got.ListID != f.listID {
			t.Errorf("entry = %+v, want added in group %v list %v", got, fakeGroupID, f.listID)
		}
		if got.ActorID == nil || *got.ActorID != f.member {
			t.Errorf("ActorID = %v, want %v", got.ActorID, f.member)
		}
		if got.ItemName == nil || *got.ItemName != "Milch" || got.Detail != nil {
			t.Errorf("ItemName=%v Detail=%+v, want Milch and nil", got.ItemName, got.Detail)
		}
		if !got.CreatedAt.Equal(serverNow) {
			t.Errorf("CreatedAt = %v, want %v", got.CreatedAt, serverNow)
		}
	})

	t.Run("update logs checked, unchecked, changed, moved, and skips losing or no-op changes", func(t *testing.T) {
		f := newFixture()
		targetList := uuid.New()
		f.lists.access[targetList] = map[uuid.UUID]bool{f.member: true}

		id := uuid.New()
		qty1 := 1.0
		unitL := UnitLiter
		noteOld := "Bio"
		c0 := mustHLC(t, at, 0, "a")
		if _, err := f.svc.Create(ctx, f.member, f.listID, NewItem{
			ID: id, Name: "Milch", Quantity: &qty1, Unit: &unitL, Note: &noteOld,
		}, c0); err != nil {
			t.Fatalf("Create: %v", err)
		}
		f.repo.activities = nil

		// Losing HLC writes nothing.
		cOlder := mustHLC(t, at.Add(-time.Second), 0, "a")
		if _, err := f.svc.Update(ctx, f.member, id, Change{Name: Some("Alt")}, cOlder); err != nil {
			t.Fatalf("outdated Update: %v", err)
		}
		if len(f.repo.activities) != 0 {
			t.Fatalf("outdated update wrote %d entries, want 0", len(f.repo.activities))
		}

		// Winning HLC with identical values writes nothing (no-op name, no-op checked=false, no-op same list).
		c1 := mustHLC(t, at.Add(time.Second), 0, "a")
		if _, err := f.svc.Update(ctx, f.member, id, Change{
			Name:    Some("Milch"),
			Checked: Some(false),
			ListID:  Some(f.listID),
		}, c1); err != nil {
			t.Fatalf("no-op Update: %v", err)
		}
		if len(f.repo.activities) != 0 {
			t.Fatalf("no-op update wrote %d entries, want 0", len(f.repo.activities))
		}

		// Check item -> KindChecked.
		c2 := mustHLC(t, at.Add(2*time.Second), 0, "a")
		if _, err := f.svc.Update(ctx, f.member, id, Change{Checked: Some(true)}, c2); err != nil {
			t.Fatalf("check Update: %v", err)
		}
		// Uncheck item -> KindUnchecked.
		c3 := mustHLC(t, at.Add(3*time.Second), 0, "a")
		if _, err := f.svc.Update(ctx, f.member, id, Change{Checked: Some(false)}, c3); err != nil {
			t.Fatalf("uncheck Update: %v", err)
		}

		// Change quantity + clear note -> KindChanged with fields [quantity, note], quantity=2, unit="l", note=nil.
		qty2 := 2.0
		c4 := mustHLC(t, at.Add(4*time.Second), 0, "a")
		if _, err := f.svc.Update(ctx, f.member, id, Change{
			Quantity: Some(&qty2),
			Note:     Some[*string](nil),
		}, c4); err != nil {
			t.Fatalf("change Update: %v", err)
		}

		// Combined rename + move -> two entries: KindChanged then KindMoved.
		c5 := mustHLC(t, at.Add(5*time.Second), 0, "a")
		if _, err := f.svc.Update(ctx, f.member, id, Change{
			Name:   Some("Hafermilch"),
			ListID: Some(targetList),
		}, c5); err != nil {
			t.Fatalf("move+rename Update: %v", err)
		}

		if len(f.repo.activities) != 5 {
			t.Fatalf("got %d entries, want 5: %+v", len(f.repo.activities), f.repo.activities)
		}

		if f.repo.activities[0].Kind != activity.KindChecked {
			t.Errorf("entry[0].Kind = %q, want checked", f.repo.activities[0].Kind)
		}
		if f.repo.activities[1].Kind != activity.KindUnchecked {
			t.Errorf("entry[1].Kind = %q, want unchecked", f.repo.activities[1].Kind)
		}

		chg := f.repo.activities[2]
		if chg.Kind != activity.KindChanged || chg.Detail == nil {
			t.Fatalf("entry[2] = %+v, want changed with detail", chg)
		}
		wantFields := []activity.ChangedField{activity.ChangedQuantity, activity.ChangedNote}
		if !slices.Equal(chg.Detail.Fields, wantFields) {
			t.Errorf("changed fields = %v, want %v", chg.Detail.Fields, wantFields)
		}
		if chg.Detail.Quantity == nil || *chg.Detail.Quantity != 2 {
			t.Errorf("detail.Quantity = %v, want 2", chg.Detail.Quantity)
		}
		if chg.Detail.Unit == nil || *chg.Detail.Unit != "l" {
			t.Errorf("detail.Unit = %v, want l", chg.Detail.Unit)
		}
		if chg.Detail.Note != nil {
			t.Errorf("detail.Note = %v, want nil (cleared)", chg.Detail.Note)
		}

		// Combined rename + move: entry[3] is changed, entry[4] is moved.
		combChg := f.repo.activities[3]
		if combChg.Kind != activity.KindChanged || combChg.ListID != targetList || combChg.ItemName == nil || *combChg.ItemName != "Hafermilch" {
			t.Errorf("entry[3] = %+v, want changed Hafermilch in targetList", combChg)
		}
		if combChg.Detail == nil || !slices.Equal(combChg.Detail.Fields, []activity.ChangedField{activity.ChangedName}) || combChg.Detail.Name == nil || *combChg.Detail.Name != "Hafermilch" {
			t.Errorf("entry[3].Detail = %+v, want name=Hafermilch", combChg.Detail)
		}
		combMove := f.repo.activities[4]
		if combMove.Kind != activity.KindMoved || combMove.ListID != targetList || combMove.ItemName == nil || *combMove.ItemName != "Hafermilch" {
			t.Errorf("entry[4] = %+v, want moved Hafermilch to targetList", combMove)
		}
		if combMove.Detail == nil || combMove.Detail.FromListID == nil || *combMove.Detail.FromListID != f.listID {
			t.Errorf("entry[4].Detail = %+v, want fromListId=%v", combMove.Detail, f.listID)
		}
	})

	t.Run("delete logs once and second delete logs nothing", func(t *testing.T) {
		f := newFixture()
		id := uuid.New()
		if _, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: id, Name: "Butter"}, mustHLC(t, at, 0, "a")); err != nil {
			t.Fatalf("Create: %v", err)
		}
		f.repo.activities = nil

		if _, err := f.svc.Delete(ctx, f.member, id); err != nil {
			t.Fatalf("first Delete: %v", err)
		}
		if _, err := f.svc.Delete(ctx, f.member, id); err != nil {
			t.Fatalf("second Delete: %v", err)
		}

		if len(f.repo.activities) != 1 {
			t.Fatalf("activities = %d, want 1", len(f.repo.activities))
		}
		got := f.repo.activities[0]
		if got.Kind != activity.KindDeleted || got.ItemName == nil || *got.ItemName != "Butter" || got.Detail != nil {
			t.Errorf("entry = %+v, want deleted Butter", got)
		}
	})

	t.Run("remove checked logs count and empty removal logs nothing", func(t *testing.T) {
		f := newFixture()
		id1, id2 := uuid.New(), uuid.New()
		for i, id := range []uuid.UUID{id1, id2} {
			if _, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: id, Name: "Item"}, mustHLC(t, at.Add(time.Duration(i)*time.Second), 0, "a")); err != nil {
				t.Fatalf("Create: %v", err)
			}
		}
		// Only check id1 and id2.
		for i, id := range []uuid.UUID{id1, id2} {
			if _, err := f.svc.Update(ctx, f.member, id, Change{Checked: Some(true)}, mustHLC(t, at.Add(time.Duration(10+i)*time.Second), 0, "a")); err != nil {
				t.Fatalf("Check: %v", err)
			}
		}
		f.repo.activities = nil

		// Removing unknown ID deletes nothing -> no activity entry.
		if _, err := f.svc.RemoveChecked(ctx, f.member, f.listID, []uuid.UUID{uuid.New()}); err != nil {
			t.Fatalf("empty RemoveChecked: %v", err)
		}
		if len(f.repo.activities) != 0 {
			t.Fatalf("empty RemoveChecked wrote %d entries, want 0", len(f.repo.activities))
		}

		// Removing 2 checked items -> one checkedRemoved entry with count=2.
		if _, err := f.svc.RemoveChecked(ctx, f.member, f.listID, []uuid.UUID{id1, id2}); err != nil {
			t.Fatalf("RemoveChecked: %v", err)
		}
		if len(f.repo.activities) != 1 {
			t.Fatalf("activities = %d, want 1", len(f.repo.activities))
		}
		got := f.repo.activities[0]
		if got.Kind != activity.KindCheckedRemoved || got.ItemName != nil {
			t.Errorf("entry = %+v, want checkedRemoved with nil ItemName", got)
		}
		if got.Detail == nil || got.Detail.Count == nil || *got.Detail.Count != 2 {
			t.Errorf("Detail = %+v, want count=2", got.Detail)
		}
	})

	t.Run("activity failure prevents publish", func(t *testing.T) {
		f := newFixture()
		f.repo.failActivity = true
		if _, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: uuid.New(), Name: "Kaffee"}, mustHLC(t, at, 0, "a")); !errors.Is(err, errRepo) {
			t.Fatalf("Create() error = %v, want errRepo", err)
		}
		if len(f.pub.events) != 0 {
			t.Errorf("published %d events after failed activity, want 0", len(f.pub.events))
		}
	})
}

func TestServicePublishesActivity(t *testing.T) {
	ctx := context.Background()

	t.Run("create publishes itemChanged before activityCreated and skips retry", func(t *testing.T) {
		f := newFixture()
		id := uuid.New()
		c := mustHLC(t, at, 0, "a")

		if _, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: id, Name: "Milch"}, c); err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		wantCalls := []string{"ItemChanged", "ActivityCreated:added"}
		if !slices.Equal(f.pub.calls, wantCalls) {
			t.Fatalf("calls = %v, want %v", f.pub.calls, wantCalls)
		}
		if len(f.pub.activities) != 1 {
			t.Fatalf("activities = %d, want 1", len(f.pub.activities))
		}
		got := f.pub.activities[0]
		if got.GroupID != fakeGroupID || got.ListID != f.listID || got.Kind != activity.KindAdded {
			t.Errorf("entry = %+v, want added in group %v list %v", got, fakeGroupID, f.listID)
		}
		if got.ActorName != "Anna" || got.ActorAvatarURL != "https://example.com/anna.png" {
			t.Errorf("actor enrichment = (%q, %q), want (Anna, https://example.com/anna.png)", got.ActorName, got.ActorAvatarURL)
		}
		if got.ItemName == nil || *got.ItemName != "Milch" {
			t.Errorf("ItemName = %v, want Milch", got.ItemName)
		}

		// Idempotent retry publishes nothing.
		f.pub.reset()
		if _, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: id, Name: "Milch"}, c); err != nil {
			t.Fatalf("Create() retry error = %v", err)
		}
		if len(f.pub.calls) != 0 {
			t.Errorf("retry published %v, want nothing", f.pub.calls)
		}
	})

	t.Run("update publishes in order, handles combined update, skips outdated and no-op activity", func(t *testing.T) {
		f := newFixture()
		targetList := uuid.New()
		f.lists.access[targetList] = map[uuid.UUID]bool{f.member: true}

		id := uuid.New()
		if _, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: id, Name: "Milch"}, mustHLC(t, at, 0, "a")); err != nil {
			t.Fatalf("Create: %v", err)
		}

		// Outdated HLC publishes nothing.
		f.pub.reset()
		if _, err := f.svc.Update(ctx, f.member, id, Change{Name: Some("Alt")}, mustHLC(t, at.Add(-time.Second), 0, "a")); err != nil {
			t.Fatalf("outdated Update: %v", err)
		}
		if len(f.pub.calls) != 0 {
			t.Fatalf("outdated update published %v, want nothing", f.pub.calls)
		}

		// No-op value change with winning HLC publishes only ItemChanged, no ActivityCreated.
		f.pub.reset()
		if _, err := f.svc.Update(ctx, f.member, id, Change{
			Name:    Some("Milch"),
			Checked: Some(false),
			ListID:  Some(f.listID),
		}, mustHLC(t, at.Add(time.Second), 0, "a")); err != nil {
			t.Fatalf("no-op Update: %v", err)
		}
		if want := []string{"ItemChanged"}; !slices.Equal(f.pub.calls, want) {
			t.Fatalf("no-op update calls = %v, want %v", f.pub.calls, want)
		}

		// Combined rename + check + move publishes ItemChanged, then changed -> checked -> moved.
		f.pub.reset()
		if _, err := f.svc.Update(ctx, f.member, id, Change{
			Name:    Some("Hafermilch"),
			Checked: Some(true),
			ListID:  Some(targetList),
		}, mustHLC(t, at.Add(2*time.Second), 0, "a")); err != nil {
			t.Fatalf("combined Update: %v", err)
		}
		want := []string{
			"ItemChanged",
			"ActivityCreated:changed",
			"ActivityCreated:checked",
			"ActivityCreated:moved",
		}
		if !slices.Equal(f.pub.calls, want) {
			t.Fatalf("combined update calls = %v, want %v", f.pub.calls, want)
		}
		if len(f.pub.activities) != 3 {
			t.Fatalf("activities = %d, want 3", len(f.pub.activities))
		}
		for i, e := range f.pub.activities {
			if e.ActorName != "Anna" || e.ActorAvatarURL != "https://example.com/anna.png" {
				t.Errorf("activity[%d] actor = (%q, %q), want enriched actor", i, e.ActorName, e.ActorAvatarURL)
			}
		}
	})

	t.Run("delete publishes itemDeleted before activityCreated and skips second delete", func(t *testing.T) {
		f := newFixture()
		id := uuid.New()
		if _, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: id, Name: "Butter"}, mustHLC(t, at, 0, "a")); err != nil {
			t.Fatalf("Create: %v", err)
		}
		f.pub.reset()

		if _, err := f.svc.Delete(ctx, f.member, id); err != nil {
			t.Fatalf("first Delete: %v", err)
		}
		want := []string{"ItemDeleted", "ActivityCreated:deleted"}
		if !slices.Equal(f.pub.calls, want) {
			t.Fatalf("calls = %v, want %v", f.pub.calls, want)
		}
		if got := f.pub.activities[0]; got.ItemName == nil || *got.ItemName != "Butter" || got.ActorName != "Anna" {
			t.Errorf("entry = %+v, want deleted Butter by Anna", got)
		}

		f.pub.reset()
		if _, err := f.svc.Delete(ctx, f.member, id); err != nil {
			t.Fatalf("second Delete: %v", err)
		}
		if len(f.pub.calls) != 0 {
			t.Errorf("second Delete published %v, want nothing", f.pub.calls)
		}
	})

	t.Run("remove checked publishes itemsDeleted before activityCreated and skips empty", func(t *testing.T) {
		f := newFixture()
		id1, id2 := uuid.New(), uuid.New()
		for i, id := range []uuid.UUID{id1, id2} {
			if _, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: id, Name: "Item"}, mustHLC(t, at.Add(time.Duration(i)*time.Second), 0, "a")); err != nil {
				t.Fatalf("Create: %v", err)
			}
			if _, err := f.svc.Update(ctx, f.member, id, Change{Checked: Some(true)}, mustHLC(t, at.Add(time.Duration(10+i)*time.Second), 0, "a")); err != nil {
				t.Fatalf("Check: %v", err)
			}
		}

		// Empty removal publishes nothing.
		f.pub.reset()
		if _, err := f.svc.RemoveChecked(ctx, f.member, f.listID, []uuid.UUID{uuid.New()}); err != nil {
			t.Fatalf("empty RemoveChecked: %v", err)
		}
		if len(f.pub.calls) != 0 {
			t.Fatalf("empty RemoveChecked published %v, want nothing", f.pub.calls)
		}

		// Removing 2 checked items publishes ItemsDeleted then ActivityCreated:checkedRemoved.
		f.pub.reset()
		if _, err := f.svc.RemoveChecked(ctx, f.member, f.listID, []uuid.UUID{id1, id2}); err != nil {
			t.Fatalf("RemoveChecked: %v", err)
		}
		want := []string{"ItemsDeleted", "ActivityCreated:checkedRemoved"}
		if !slices.Equal(f.pub.calls, want) {
			t.Fatalf("calls = %v, want %v", f.pub.calls, want)
		}
		got := f.pub.activities[0]
		if got.Detail == nil || got.Detail.Count == nil || *got.Detail.Count != 2 {
			t.Errorf("Detail = %+v, want count=2", got.Detail)
		}
	})

	t.Run("failures in RecordActivity or commit publish nothing", func(t *testing.T) {
		modes := []struct {
			name string
			fail func(r *fakeRepo)
		}{
			{"RecordActivity fails", func(r *fakeRepo) { r.failActivity = true }},
			{"commit fails", func(r *fakeRepo) { r.failCommit = true }},
		}
		for _, mode := range modes {
			t.Run(mode.name, func(t *testing.T) {
				f := newFixture()
				id := uuid.New()
				if _, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: id, Name: "Kaffee"}, mustHLC(t, at, 0, "a")); err != nil {
					t.Fatalf("seed Create: %v", err)
				}
				if _, err := f.svc.Update(ctx, f.member, id, Change{Checked: Some(true)}, mustHLC(t, at.Add(time.Second), 0, "a")); err != nil {
					t.Fatalf("seed Check: %v", err)
				}

				mode.fail(f.repo)
				f.pub.reset()

				if _, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: uuid.New(), Name: "Tee"}, mustHLC(t, at.Add(2*time.Second), 0, "a")); !errors.Is(err, errRepo) {
					t.Errorf("Create() error = %v, want errRepo", err)
				}
				if _, err := f.svc.Update(ctx, f.member, id, Change{Name: Some("Espresso")}, mustHLC(t, at.Add(3*time.Second), 0, "a")); !errors.Is(err, errRepo) {
					t.Errorf("Update() error = %v, want errRepo", err)
				}
				if _, err := f.svc.Delete(ctx, f.member, id); !errors.Is(err, errRepo) {
					t.Errorf("Delete() error = %v, want errRepo", err)
				}
				// Re-seed an undeleted checked item for RemoveChecked if needed (fakeRepo mutated in-memory).
				id2 := uuid.New()
				f.repo.items[id2] = Item{ID: id2, ListID: f.listID, Name: "Zucker", Checked: true, Clocks: Clocks{}}
				if _, err := f.svc.RemoveChecked(ctx, f.member, f.listID, []uuid.UUID{id2}); !errors.Is(err, errRepo) {
					t.Errorf("RemoveChecked() error = %v, want errRepo", err)
				}

				if len(f.pub.calls) != 0 {
					t.Errorf("published %v on failure, want nothing", f.pub.calls)
				}
			})
		}
	})
}
