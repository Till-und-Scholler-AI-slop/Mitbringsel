package item

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/group"
	"tuolino/internal/list"
)

// moveTimeout is far more than the moves below need. They only reach it if
// they wait for each other forever.
const moveTimeout = 15 * time.Second

// withConnections returns the item service on a pool of its own with only n
// connections. The test itself keeps using d.pool.
func (d batchDB) withConnections(ctx context.Context, t *testing.T, n int32) *Service {
	t.Helper()
	cfg := d.pool.Config()
	cfg.MaxConns = n
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	lists := list.NewService(list.NewPostgresRepository(pool), group.NewPostgresRepository(pool), nil)
	return NewService(NewPostgresRepository(pool), lists, nil)
}

// secondList adds a list to a household.
func (d batchDB) secondList(ctx context.Context, t *testing.T, actor, groupID uuid.UUID) uuid.UUID {
	t.Helper()
	l, err := d.lists.Create(ctx, actor, groupID, "Baumarkt", "")
	if err != nil {
		t.Fatal(err)
	}
	return l.ID
}

// TestMove_connections lets as many moves run at once as the pool has
// connections (#573). A move that takes a second connection inside its
// transaction waits for one that only the other moves could give back, and
// they wait, too. PostgreSQL does not see that as a deadlock.
//
// The target list is locked until every move is inside its transaction, so
// all connections are certain to be taken.
func TestMove_connections(t *testing.T) {
	d := newBatchDB(t)
	for _, connections := range []int{1, 3} {
		t.Run(fmt.Sprintf("%d at once", connections), func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), moveTimeout)
			defer cancel()
			svc := d.withConnections(ctx, t, int32(connections))
			anna := newTestUser(t, d.pool, "anna-"+uuid.NewString())
			groupID, listID := d.household(t, anna)
			targetID := d.secondList(ctx, t, anna, groupID)

			moves := make([]func() error, connections)
			for i := range moves {
				it := d.create(t, anna, listID, fmt.Sprintf("Artikel %d", i))
				moves[i] = func() error {
					_, err := svc.Update(ctx, anna, it.ID, Change{ListID: Some(targetID)}, mustHLC(t, time.Now(), 0, "anna"))
					return err
				}
			}

			for i, err := range d.overlap(ctx, t, lockList, targetID, moves...) {
				if err != nil {
					t.Errorf("move %d: error = %v, want none", i, err)
				}
			}
			if n := d.count(t, `SELECT count(*) FROM items WHERE list_id = $1`, targetID); n != connections {
				t.Errorf("%d items in the target list, want %d", n, connections)
			}
		})
	}
}

// TestMove_archivedWhileWaiting: a move may wait for its item after it has
// locked the target list, and that lock does not keep anybody from archiving
// the list. So the move has to look at the list after the wait.
func TestMove_archivedWhileWaiting(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), moveTimeout)
	defer cancel()
	anna := newTestUser(t, d.pool, "anna")
	groupID, listID := d.household(t, anna)
	targetID := d.secondList(ctx, t, anna, groupID)
	it := d.create(t, anna, listID, "Milch")

	errs := d.overlap(ctx, t, lockItem, it.ID,
		func() error {
			_, err := d.svc.Update(ctx, anna, it.ID, Change{ListID: Some(targetID)}, mustHLC(t, time.Now(), 0, "anna"))
			return err
		},
		func() error {
			if _, err := d.lists.Archive(ctx, anna, targetID); err != nil {
				return err
			}
			// Waits for the item, too: that tells overlap that the list is
			// archived by now.
			_, err := d.pool.Exec(ctx, lockItem, it.ID)
			return err
		})

	if !errors.Is(errs[0], ErrListArchived) {
		t.Errorf("move error = %v, want %v", errs[0], ErrListArchived)
	}
	if errs[1] != nil {
		t.Errorf("archive error = %v, want none", errs[1])
	}
	if stored, err := d.repo.Get(ctx, it.ID); err != nil || stored.ListID != listID {
		t.Errorf("stored item = %+v, %v, want it in its old list", stored, err)
	}
}
