package item

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/account"
	"tuolino/internal/group"
)

// TestLockOrder lets every write of items meet every deletion that takes
// something away from it. Both need the same rows; if they lock them in
// a different order, they wait for each other, and PostgreSQL ends one of
// them with a deadlock error after a second.
//
// A third transaction holds a row that both need until both are waiting. So
// the overlap is certain, and who gets the row first is known, too: whoever
// asked first.
func TestLockOrder(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	groups := group.NewService(d.groups, nil)
	accounts := account.NewService(account.NewPostgresRepository(d.pool), nil)

	// home is a household of anna with a list and a checked item of ben.
	type home struct {
		anna, ben, groupID, listID uuid.UUID
		item                       Item
	}
	const (
		lockList = `SELECT 1 FROM lists WHERE id = $1 FOR UPDATE`
		lockItem = `SELECT 1 FROM items WHERE id = $1 FOR UPDATE`
	)

	writes := []struct {
		name string
		run  func(h home) error
		// newItem is set if there is no item yet to wait for.
		newItem bool
		// gone is the answer if the deletion was first.
		gone error
		// emptyIsFine is set if a deleted list alone is no error.
		emptyIsFine bool
	}{
		{name: "create", newItem: true, gone: ErrNotFound, run: func(h home) error {
			_, err := d.svc.Create(ctx, h.ben, h.listID, newBatchItem(t, "Eier"), mustHLC(t, time.Now(), 0, "ben"))
			return err
		}},
		{name: "update", gone: ErrNotFound, run: func(h home) error {
			_, err := d.svc.Update(ctx, h.ben, h.item.ID, Change{Checked: Some(false)}, mustHLC(t, time.Now(), 0, "ben"))
			return err
		}},
		{name: "delete", gone: ErrNotFound, run: func(h home) error {
			_, err := d.svc.Delete(ctx, h.ben, h.item.ID)
			return err
		}},
		{name: "remove checked", gone: ErrNotFound, emptyIsFine: true, run: func(h home) error {
			_, err := d.svc.RemoveChecked(ctx, h.ben, h.listID, []uuid.UUID{h.item.ID})
			return err
		}},
		{name: "batch", gone: ErrListNotFound, run: func(h home) error {
			batch := Batch{RecipeID: uuid.New(), Creates: []NewItem{newBatchItem(t, "Eier")}, Updates: []BatchUpdate{raiseTo(t, h.item, 700)}}
			_, err := d.svc.AddBatch(ctx, h.ben, h.listID, batch, mustHLC(t, time.Now(), 0, "ben"))
			return err
		}},
	}
	deletions := []struct {
		name string
		run  func(h home) error
	}{
		{name: "household", run: func(h home) error { return groups.Delete(ctx, h.anna, h.groupID) }},
		{name: "list", run: func(h home) error { return d.lists.Delete(ctx, h.anna, h.listID) }},
		{name: "account", run: func(h home) error { return accounts.Delete(ctx, h.ben, account.Request{}) }},
	}

	newHome := func(t *testing.T) home {
		t.Helper()
		h := home{anna: newTestUser(t, d.pool, "anna-"+uuid.NewString()), ben: newTestUser(t, d.pool, "ben-"+uuid.NewString())}
		h.groupID, h.listID = d.household(t, h.anna, h.ben)
		h.item = d.create(t, h.ben, h.listID, "Mehl")
		if _, err := d.svc.Update(ctx, h.ben, h.item.ID, Change{Checked: Some(true)}, mustHLC(t, time.Now().Add(-time.Second), 0, "ben")); err != nil {
			t.Fatalf("check item: %v", err)
		}
		return h
	}
	// overlap runs both while the row is held, first before second.
	overlap := func(t *testing.T, lockSQL string, id uuid.UUID, first, second func() error) (errFirst, errSecond error) {
		t.Helper()
		tx, err := d.pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if _, err := tx.Exec(ctx, lockSQL, id); err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		wg.Go(func() { errFirst = first() })
		d.waitForLocks(t, 1)
		wg.Go(func() { errSecond = second() })
		d.waitForLocks(t, 2)
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		wg.Wait()
		return errFirst, errSecond
	}

	for _, w := range writes {
		for _, del := range deletions {
			t.Run(w.name+" before "+del.name+" is deleted", func(t *testing.T) {
				h := newHome(t)
				lockSQL, id := lockItem, h.item.ID
				if w.newItem {
					lockSQL, id = lockList, h.listID
				}
				errWrite, errDelete := overlap(t, lockSQL, id,
					func() error { return w.run(h) }, func() error { return del.run(h) })
				if errWrite != nil || errDelete != nil {
					t.Errorf("write error = %v, delete error = %v, want none", errWrite, errDelete)
				}
			})

			t.Run(w.name+" after "+del.name+" is deleted", func(t *testing.T) {
				h := newHome(t)
				errDelete, errWrite := overlap(t, lockItem, h.item.ID,
					func() error { return del.run(h) }, func() error { return w.run(h) })
				if errDelete != nil {
					t.Errorf("delete error = %v, want none", errDelete)
				}
				want := w.gone
				if del.name == "list" && w.emptyIsFine {
					want = nil
				}
				if !errors.Is(errWrite, want) {
					t.Errorf("write error = %v, want %v", errWrite, want)
				}
			})
		}
	}
}
