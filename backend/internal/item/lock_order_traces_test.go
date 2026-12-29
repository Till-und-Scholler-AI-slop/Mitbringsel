package item

import (
	"context"
	"crypto/rand"
	"testing"
	"time"

	"tuolino/internal/activity"
	"tuolino/internal/auth"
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
