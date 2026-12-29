package item

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"tuolino/internal/account"
	"tuolino/internal/group"
)

// What the third transaction of a lock order test holds.
const (
	lockUser  = `SELECT 1 FROM users WHERE id = $1 FOR UPDATE`
	lockGroup = `SELECT 1 FROM groups WHERE id = $1 FOR UPDATE`
	lockList  = `SELECT 1 FROM lists WHERE id = $1 FOR UPDATE`
	lockItem  = `SELECT 1 FROM items WHERE id = $1 FOR UPDATE`
	lockSave  = `SELECT 1 FROM recipe_saves WHERE recipe_id = $1 FOR UPDATE`
	lockImage = `SELECT 1 FROM recipe_images WHERE recipe_id = $1 FOR UPDATE`
)

// hold locks a row with lockSQL in a transaction of its own until release is
// called, or until the test ends.
//
// The transaction does not take its connection from the pool: that has only as
// many as the machine has CPUs, but at least 4, and whoever waits for the row
// and waitForLocks need one each.
func (d batchDB) hold(ctx context.Context, t *testing.T, lockSQL string, id any) (release func()) {
	t.Helper()
	conn, err := pgx.ConnectConfig(ctx, d.pool.Config().ConnConfig)
	if err != nil {
		t.Fatal(err)
	}
	// Closing the connection ends its transaction. t.Cleanup is like defer
	// for the whole test, so the row gets free even if the test fails before
	// it calls release.
	t.Cleanup(func() { _ = conn.Close(context.WithoutCancel(ctx)) })
	tx, err := conn.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	tag, err := tx.Exec(ctx, lockSQL, id)
	if err != nil {
		t.Fatal(err)
	}
	if tag.RowsAffected() != 1 {
		t.Fatalf("%s: locked %d rows, want 1", lockSQL, tag.RowsAffected())
	}
	return func() {
		t.Helper()
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
	}
}

// overlap runs the functions while a third transaction holds the row that
// lockSQL locks: each starts once the one before it waits. The row is free
// again when all of them wait. It returns their errors in the same order.
func (d batchDB) overlap(ctx context.Context, t *testing.T, lockSQL string, id uuid.UUID, fns ...func() error) []error {
	t.Helper()
	release := d.hold(ctx, t, lockSQL, id)
	errs := make([]error, len(fns))
	var wg sync.WaitGroup
	for i, fn := range fns {
		wg.Go(func() { errs[i] = fn() })
		d.waitForLocks(t, i+1)
	}
	release()
	wg.Wait()
	return errs
}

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

	// home is a household of anna with a list and three checked items of ben.
	// They were checked in the reverse order of their IDs, so a deletion that
	// takes the rows as PostgreSQL finds them starts at the other end than
	// a write that goes by ID.
	type home struct {
		anna, ben, groupID, listID uuid.UUID
		itemIDs                    []uuid.UUID
		// item is the one in the middle: both ends are locked before it.
		item Item
	}

	writes := []struct {
		name string
		run  func(h home) error
		// newItem is set if there is no item yet to wait for.
		newItem bool
		// gone is the answer if the deletion was first.
		gone error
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
		{name: "remove checked", gone: ErrListNotFound, run: func(h home) error {
			_, err := d.svc.RemoveChecked(ctx, h.ben, h.listID, h.itemIDs)
			return err
		}},
		{name: "batch", gone: ErrListNotFound, run: func(h home) error {
			batch := Batch{RecipeID: uuid.New(), Creates: []NewItem{newBatchItem(t, "Eier")}, Updates: []BatchUpdate{raiseTo(t, h.item, 700)}}
			_, err := d.svc.AddBatch(ctx, h.ben, h.listID, batch, mustHLC(t, time.Now(), 0, "ben"))
			return err
		}},
	}
	deleteAccount := func(h home) error { return accounts.Delete(ctx, h.ben, account.Request{}) }
	deletions := []struct {
		name string
		run  func(h home) error
	}{
		{name: "household", run: func(h home) error { return groups.Delete(ctx, h.anna, h.groupID) }},
		{name: "list", run: func(h home) error { return d.lists.Delete(ctx, h.anna, h.listID) }},
		{name: "account", run: deleteAccount},
	}

	newHome := func(t *testing.T) home {
		t.Helper()
		h := home{anna: newTestUser(t, d.pool, "anna-"+uuid.NewString()), ben: newTestUser(t, d.pool, "ben-"+uuid.NewString())}
		h.groupID, h.listID = d.household(t, h.anna, h.ben)
		var items []Item
		for _, name := range []string{"Mehl", "Milch", "Brot"} {
			it := d.create(t, h.ben, h.listID, name)
			items = append(items, it)
			h.itemIDs = append(h.itemIDs, it.ID)
		}
		h.item = items[1]
		for _, it := range slices.Backward(items) {
			if _, err := d.svc.Update(ctx, h.ben, it.ID, Change{Checked: Some(true)}, mustHLC(t, time.Now().Add(-time.Second), 0, "ben")); err != nil {
				t.Fatalf("check item: %v", err)
			}
		}
		return h
	}
	for _, w := range writes {
		for _, del := range deletions {
			t.Run(w.name+" before "+del.name+" is deleted", func(t *testing.T) {
				h := newHome(t)
				lockSQL, id := lockItem, h.item.ID
				if w.newItem {
					lockSQL, id = lockList, h.listID
				}
				errs := d.overlap(ctx, t, lockSQL, id,
					func() error { return w.run(h) }, func() error { return del.run(h) })
				errWrite, errDelete := errs[0], errs[1]
				if errWrite != nil || errDelete != nil {
					t.Errorf("write error = %v, delete error = %v, want none", errWrite, errDelete)
				}
			})

			t.Run(w.name+" after "+del.name+" is deleted", func(t *testing.T) {
				h := newHome(t)
				errs := d.overlap(ctx, t, lockItem, h.item.ID,
					func() error { return del.run(h) }, func() error { return w.run(h) })
				errDelete, errWrite := errs[0], errs[1]
				if errDelete != nil {
					t.Errorf("delete error = %v, want none", errDelete)
				}
				if !errors.Is(errWrite, w.gone) {
					t.Errorf("write error = %v, want %v", errWrite, w.gone)
				}
			})
		}

		// Above, a write has both its user and its household before it waits.
		// Here it waits for the user, so it must not have the household yet:
		// deleting the account needs that one next.
		t.Run(w.name+" waits for the account before it locks the household", func(t *testing.T) {
			h := newHome(t)
			errs := d.overlap(ctx, t, lockUser, h.ben,
				func() error { return deleteAccount(h) }, func() error { return w.run(h) })
			errDelete, errWrite := errs[0], errs[1]
			if errDelete != nil {
				t.Errorf("delete error = %v, want none", errDelete)
			}
			if !errors.Is(errWrite, w.gone) {
				t.Errorf("write error = %v, want %v", errWrite, w.gone)
			}
		})
	}
}
