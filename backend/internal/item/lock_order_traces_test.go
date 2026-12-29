package item

import (
	"context"
	"crypto/rand"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/account"
	"tuolino/internal/activity"
	"tuolino/internal/auth"
	"tuolino/internal/group"
	"tuolino/internal/platform/db/sqlcgen"
)

// The tests in this file are about what people leave behind: entries in the
// activity, invites and sessions (#570). Whether two transactions that change
// many of these rows really deadlock depends on the order PostgreSQL happens
// to find them in, so a test that waits for a deadlock could turn green
// without a reason. These hold one row and check who waits for it, and who
// must not.

// What the third transaction of these tests holds, see lock_order_test.go.
const (
	lockEntry   = `SELECT 1 FROM activity_entries WHERE id = $1 FOR UPDATE`
	lockInvite  = `SELECT 1 FROM group_invites WHERE id = $1 FOR UPDATE`
	lockSession = `SELECT 1 FROM sessions WHERE id_hash = $1 FOR UPDATE`
	lockRecipe  = `SELECT 1 FROM recipes WHERE id = $1 FOR UPDATE`
)

// insert runs an INSERT ... RETURNING and returns the key of the new row.
func (d batchDB) insert(t *testing.T, sql string, args ...any) (key any) {
	t.Helper()
	if err := d.pool.QueryRow(context.Background(), sql, args...).Scan(&key); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
	return key
}

// randomHash returns 32 random bytes, the size of a SHA-256 hash.
func randomHash() []byte {
	b := make([]byte, 32)
	_, _ = rand.Read(b) // never fails, see its documentation
	return b
}

// TestLockOrder_cleanupSkipsLockedRows: the cleanup jobs lock many rows in no
// particular order, so they must never wait for one. They leave it to the
// next run.
func TestLockOrder_cleanupSkipsLockedRows(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	anna := newTestUser(t, d.pool, "anna")
	groupID, listID := d.household(t, anna)
	cutoff := time.Now().Add(-time.Hour)
	due, notDue := cutoff.Add(-time.Minute), cutoff.Add(time.Minute)

	jobs := []struct {
		name string
		// add stores a row that is due if at is before the cutoff.
		add     func(t *testing.T, at time.Time) (key any)
		lockSQL string
		// leftSQL counts the rows with the given keys.
		leftSQL string
		run     func(ctx context.Context, cutoff time.Time) (int64, error)
	}{
		{
			name: "activity",
			add: func(t *testing.T, at time.Time) any {
				return d.insert(t, `INSERT INTO activity_entries (group_id, list_id, actor_id, kind, item_name, created_at)
					VALUES ($1, $2, $3, 'added', 'Milch', $4) RETURNING id`, groupID, listID, anna, at)
			},
			lockSQL: lockEntry,
			leftSQL: `SELECT count(*) FROM activity_entries WHERE id = ANY($1)`,
			run:     activity.NewPostgresRepository(sqlcgen.New(d.pool)).DeleteOlderThan,
		},
		{
			name: "invites",
			add: func(t *testing.T, at time.Time) any {
				return d.insert(t, `INSERT INTO group_invites (group_id, token_hash, created_by, expires_at)
					VALUES ($1, $2, $3, $4) RETURNING id`, groupID, randomHash(), anna, at)
			},
			lockSQL: lockInvite,
			leftSQL: `SELECT count(*) FROM group_invites WHERE id = ANY($1)`,
			run:     d.groups.DeleteStaleInvites,
		},
		{
			name: "sessions",
			add: func(t *testing.T, at time.Time) any {
				return d.insert(t, `INSERT INTO sessions (id_hash, user_id, expires_at)
					VALUES ($1, $2, $3) RETURNING id_hash`, randomHash(), anna, at)
			},
			lockSQL: lockSession,
			leftSQL: `SELECT count(*) FROM sessions WHERE id_hash = ANY($1)`,
			run:     auth.NewPostgresSessionRepository(sqlcgen.New(d.pool)).DeleteExpired,
		},
	}

	for _, job := range jobs {
		t.Run(job.name, func(t *testing.T) {
			first, held, last := job.add(t, due), job.add(t, due), job.add(t, due)
			fresh := job.add(t, notDue)
			release := d.hold(ctx, t, job.lockSQL, held)

			// If the job waited, it would do so until this context ends.
			jobCtx, cancel := context.WithTimeout(ctx, batchTimeout)
			defer cancel()
			if n, err := job.run(jobCtx, cutoff); err != nil || n != 2 {
				t.Errorf("with a locked row: deleted %d, error = %v, want 2 and none", n, err)
			}
			if n := d.count(t, job.leftSQL, []any{first, last}); n != 0 {
				t.Errorf("%d rows that nobody held are left, want none", n)
			}
			if n := d.count(t, job.leftSQL, []any{held, fresh}); n != 2 {
				t.Errorf("%d rows are left, want the locked one and the one that is not due", n)
			}

			release()
			if n, err := job.run(jobCtx, cutoff); err != nil || n != 1 {
				t.Errorf("after the release: deleted %d, error = %v, want 1 and none", n, err)
			}
			if n := d.count(t, job.leftSQL, []any{held}); n != 0 {
				t.Error("the row is still there after the next run")
			}
			if n := d.count(t, job.leftSQL, []any{fresh}); n != 1 {
				t.Error("the row that is not due is gone")
			}
		})
	}
}

// addEntry stores an entry of the activity as if actor had added an item.
func (d batchDB) addEntry(t *testing.T, groupID, listID, actor uuid.UUID) (id any) {
	t.Helper()
	return d.insert(t, `INSERT INTO activity_entries (group_id, list_id, actor_id, kind, item_name)
		VALUES ($1, $2, $3, 'added', 'Milch') RETURNING id`, groupID, listID, actor)
}

// waitsForLock starts fn and returns once it waits for a lock. The channel
// gets its error when it ends. The test fails if fn ends without waiting.
func (d batchDB) waitsForLock(t *testing.T, fn func() error) <-chan error {
	t.Helper()
	// Room for one error, so the goroutine can end even if nobody reads it.
	done := make(chan error, 1)
	go func() { done <- fn() }()
	waiting := `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
	for deadline := time.Now().Add(batchTimeout); d.count(t, waiting) == 0; {
		if time.Now().After(deadline) {
			t.Fatal("it neither waits for a lock nor ends")
		}
		select {
		case err := <-done:
			t.Fatalf("it did not wait for the lock; error = %v", err)
		case <-time.After(5 * time.Millisecond):
		}
	}
	return done
}

// TestLockOrder_accountLocksTraces: deleting an account locks every household
// and list in which something still names the user, before anything else that
// others may need. Whoever deletes such a household or list locks it first,
// too, so they never meet in the middle of its entries and invites.
func TestLockOrder_accountLocksTraces(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	accounts := account.NewService(account.NewPostgresRepository(d.pool), nil)

	tests := []struct {
		name string
		// leave makes carl, who is no member, leave a trace. It returns the
		// key of a new row that names carl, or nil if there is none.
		leave func(t *testing.T, groupID, listID, carl uuid.UUID) (key any)
		// lockTrace locks that row.
		lockTrace string
		// anonymous counts the rows with that key that name nobody any more.
		anonymous string
		// holdList is set if the list is held instead of the household.
		holdList bool
	}{
		{
			name: "household with an entry",
			leave: func(t *testing.T, groupID, listID, carl uuid.UUID) any {
				return d.addEntry(t, groupID, listID, carl)
			},
			lockTrace: lockEntry,
			anonymous: `SELECT count(*) FROM activity_entries WHERE id = $1 AND actor_id IS NULL`,
		},
		{
			name: "household with an invite",
			leave: func(t *testing.T, groupID, _, carl uuid.UUID) any {
				return d.insert(t, `INSERT INTO group_invites (group_id, token_hash, created_by, expires_at)
					VALUES ($1, $2, $3, now() + interval '1 day') RETURNING id`, groupID, randomHash(), carl)
			},
			lockTrace: lockInvite,
			anonymous: `SELECT count(*) FROM group_invites WHERE id = $1 AND created_by IS NULL`,
		},
		{
			name: "household they created",
			leave: func(t *testing.T, groupID, _, carl uuid.UUID) any {
				d.exec(t, `UPDATE groups SET created_by = $2 WHERE id = $1`, groupID, carl)
				return nil
			},
		},
		{
			name: "household they are in",
			leave: func(t *testing.T, groupID, _, carl uuid.UUID) any {
				if err := d.groups.AddMember(ctx, groupID, carl, group.RoleMember); err != nil {
					t.Fatal(err)
				}
				return nil
			},
		},
		{
			name: "list with an entry",
			leave: func(t *testing.T, groupID, listID, carl uuid.UUID) any {
				return d.addEntry(t, groupID, listID, carl)
			},
			lockTrace: lockEntry,
			anonymous: `SELECT count(*) FROM activity_entries WHERE id = $1 AND actor_id IS NULL`,
			holdList:  true,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			anna, carl := newTestUser(t, d.pool, "anna-"+uuid.NewString()), newTestUser(t, d.pool, "carl-"+uuid.NewString())
			groupID, listID := d.household(t, anna)
			trace := tt.leave(t, groupID, listID, carl)
			// Recipes come next in the order, so this one must be free.
			recipeID := d.recipe(t, carl, "private", "Lasagne")

			lockSQL, held := lockGroup, groupID
			if tt.holdList {
				lockSQL, held = lockList, listID
			}
			release := d.hold(ctx, t, lockSQL, held)
			deleted := d.waitsForLock(t, func() error { return accounts.Delete(ctx, carl, account.Request{}) })

			// NOWAIT is an error if somebody holds the row.
			if _, err := d.pool.Exec(ctx, lockRecipe+` NOWAIT`, recipeID); err != nil {
				t.Errorf("the deletion waits, but holds the recipe already: %v", err)
			}
			if trace != nil {
				if _, err := d.pool.Exec(ctx, tt.lockTrace+` NOWAIT`, trace); err != nil {
					t.Errorf("the deletion waits, but holds the trace already: %v", err)
				}
			}

			release()
			if err := <-deleted; err != nil {
				t.Fatalf("Delete() error = %v", err)
			}
			if n := d.count(t, `SELECT count(*) FROM users WHERE id = $1`, carl); n != 0 {
				t.Error("the account is still there")
			}
			if n := d.count(t, `SELECT count(*) FROM lists WHERE id = $1`, listID); n != 1 {
				t.Error("the list of the others is gone")
			}
			if trace != nil && d.count(t, tt.anonymous, trace) != 1 {
				t.Error("the trace is gone or still names the account")
			}
		})
	}
}

// TestLockOrder_tracesAndDeletions: a household or list is deleted while a
// former member deletes their account. Both succeed, in both orders.
func TestLockOrder_tracesAndDeletions(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	groups := group.NewService(d.groups, nil)
	accounts := account.NewService(account.NewPostgresRepository(d.pool), nil)

	for _, tt := range []struct {
		name    string
		lockSQL string
		id      func(h sharedHome) uuid.UUID
		run     func(h sharedHome) error
		leftSQL string
	}{
		{
			name:    "household",
			lockSQL: lockGroup,
			id:      func(h sharedHome) uuid.UUID { return h.groupID },
			run:     func(h sharedHome) error { return groups.Delete(ctx, h.anna, h.groupID) },
			leftSQL: `SELECT count(*) FROM groups WHERE id = $1`,
		},
		{
			name:    "list",
			lockSQL: lockList,
			id:      func(h sharedHome) uuid.UUID { return h.listID },
			run:     func(h sharedHome) error { return d.lists.Delete(ctx, h.anna, h.listID) },
			leftSQL: `SELECT count(*) FROM lists WHERE id = $1`,
		},
	} {
		for _, accountFirst := range []bool{true, false} {
			order := tt.name + " before account"
			if accountFirst {
				order = "account before " + tt.name
			}
			t.Run(order, func(t *testing.T) {
				// The items are from carl, who has left since, so three entries
				// of the activity name carl.
				h := d.sharedHome(t)
				first := func() error { return accounts.Delete(ctx, h.carl, account.Request{}) }
				second := func() error { return tt.run(h) }
				if !accountFirst {
					first, second = second, first
				}
				if err := errors.Join(d.overlap(ctx, t, tt.lockSQL, tt.id(h), first, second)...); err != nil {
					t.Errorf("errors = %v, want none", err)
				}
				if n := d.count(t, `SELECT count(*) FROM users WHERE id = $1`, h.carl); n != 0 {
					t.Error("the account is still there")
				}
				if n := d.count(t, tt.leftSQL, tt.id(h)); n != 0 {
					t.Errorf("the %s is still there", tt.name)
				}
			})
		}
	}
}

// TestLockOrder_tracesOfTwoAccounts: anna and ben have both left the other
// one's household, and delete their accounts at once. If each locked their
// own household first, they would wait for each other.
func TestLockOrder_tracesOfTwoAccounts(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	accounts := account.NewService(account.NewPostgresRepository(d.pool), nil)
	anna, ben := newTestUser(t, d.pool, "anna"), newTestUser(t, d.pool, "ben")
	annas, annasList := d.household(t, anna)
	bens, bensList := d.household(t, ben)
	d.addEntry(t, annas, annasList, ben)
	d.addEntry(t, bens, bensList, anna)

	err := errors.Join(d.overlap(ctx, t, lockGroup, annas,
		func() error { return accounts.Delete(ctx, anna, account.Request{DeleteGroupIDs: []uuid.UUID{annas}}) },
		func() error { return accounts.Delete(ctx, ben, account.Request{DeleteGroupIDs: []uuid.UUID{bens}}) })...)
	if err != nil {
		t.Errorf("errors = %v, want none", err)
	}
	if n := d.count(t, `SELECT (SELECT count(*) FROM users) + (SELECT count(*) FROM groups)`); n != 0 {
		t.Errorf("%d accounts and households are left, want none", n)
	}
}
