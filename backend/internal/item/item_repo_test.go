package item

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"tuolino/db/migrations"
	"tuolino/internal/activity"
	"tuolino/internal/fracindex"
	"tuolino/internal/group"
	"tuolino/internal/list"
	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/platform/db/sqlcgen"
)

// newTestUser stores a user and returns its ID. name keeps subjects unique
// across subtests that share one database.
func newTestUser(t *testing.T, pool *pgxpool.Pool, name string) uuid.UUID {
	t.Helper()
	u, err := sqlcgen.New(pool).UpsertUserByGoogleSub(context.Background(), sqlcgen.UpsertUserByGoogleSubParams{
		GoogleSub:   "test-" + name,
		Email:       name + "@example.com",
		DisplayName: name,
	})
	if err != nil {
		t.Fatalf("create user %s: %v", name, err)
	}
	return u.ID
}

func newItemID(t *testing.T) uuid.UUID {
	t.Helper()
	id, err := uuid.NewV7()
	if err != nil {
		t.Fatalf("new item id: %v", err)
	}
	return id
}

// storedSeqPublisher reads the item from the database, over a connection of
// its own, at the moment the service publishes. A publish before the commit
// would see the old row there.
type storedSeqPublisher struct {
	repo       *PostgresRepository
	activities *activity.PostgresRepository

	mu sync.Mutex
	// published and stored are the serverSeq of each event and the one the
	// database had at that moment; storeErrs are failed reads.
	published, stored   []int64
	publishedActivities []activity.Entry
	storedActivityFound []bool
	storeErrs           []error
}

func (p *storedSeqPublisher) ItemChanged(ctx context.Context, _, _ uuid.UUID, it Item) {
	p.record(ctx, it)
}

func (p *storedSeqPublisher) ItemsChanged(ctx context.Context, _, _ uuid.UUID, items []Item) {
	for _, it := range items {
		p.record(ctx, it)
	}
}

func (p *storedSeqPublisher) ItemDeleted(ctx context.Context, _, _ uuid.UUID, it Item) {
	p.record(ctx, it)
}

func (p *storedSeqPublisher) ItemsDeleted(ctx context.Context, _, _, _ uuid.UUID, tombstones []Item) {
	for _, it := range tombstones {
		p.record(ctx, it)
	}
}

func (p *storedSeqPublisher) ActivityCreated(ctx context.Context, entry activity.Entry) {
	entries, err := p.activities.ListForGroup(ctx, entry.GroupID, nil, 20)
	found := false
	if entry.ID != uuid.Nil {
		for _, e := range entries {
			if e.ID == entry.ID {
				found = true
				break
			}
		}
	}

	p.mu.Lock()
	defer p.mu.Unlock()
	p.publishedActivities = append(p.publishedActivities, entry)
	p.storedActivityFound = append(p.storedActivityFound, found)
	if err != nil {
		p.storeErrs = append(p.storeErrs, err)
	}
}

func (p *storedSeqPublisher) record(ctx context.Context, it Item) {
	stored, err := p.repo.Get(ctx, it.ID)

	p.mu.Lock()
	defer p.mu.Unlock()
	p.published = append(p.published, it.ServerSeq)
	p.stored = append(p.stored, stored.ServerSeq)
	if err != nil {
		p.storeErrs = append(p.storeErrs, err)
	}
}

// deletedPublisher collects the tombstones of ItemsDeleted.
type deletedPublisher struct {
	noPublisher

	mu      sync.Mutex
	deleted []Item
}

func (p *deletedPublisher) ItemsDeleted(_ context.Context, _, _, _ uuid.UUID, tombstones []Item) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.deleted = append(p.deleted, tombstones...)
}

// take returns the tombstones collected so far and starts over.
func (p *deletedPublisher) take() []Item {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := p.deleted
	p.deleted = nil
	return out
}

// itemsWithIDs returns items that only carry the IDs, for idsOf.
func itemsWithIDs(ids []uuid.UUID) []Item {
	items := make([]Item, len(ids))
	for i, id := range ids {
		items[i] = Item{ID: id}
	}
	return items
}

// TestPostgresRepository shares one container across its subtests; each
// subtest creates its own users and lists. The item service runs on the real
// list and group services, so access is checked against the database, too.
func TestPostgresRepository(t *testing.T) {
	pool := dbtest.NewPool(t)
	ctx := context.Background()
	groupRepo := group.NewPostgresRepository(pool)
	groups := group.NewService(groupRepo, nil)
	lists := list.NewService(list.NewPostgresRepository(pool), groupRepo, nil)
	repo := NewPostgresRepository(pool)
	svc := NewService(repo, lists, nil)

	// newList makes a user with a group and a list, and returns both.
	newList := func(t *testing.T, name string) (user, listID uuid.UUID) {
		t.Helper()
		user = newTestUser(t, pool, name)
		g, err := groups.Create(ctx, user, "WG")
		if err != nil {
			t.Fatalf("create group: %v", err)
		}
		l, err := lists.Create(ctx, user, g.ID, "Supermarkt", "")
		if err != nil {
			t.Fatalf("create list: %v", err)
		}
		return user, l.ID
	}
	now := time.Now()
	clock := func(t *testing.T, offset time.Duration, node string) HLC {
		t.Helper()
		return mustHLC(t, now.Add(offset), 0, node)
	}

	t.Run("create, get and list round trip every field", func(t *testing.T) {
		anna, listID := newList(t, "create-anna")
		id := newItemID(t)
		c := clock(t, 0, "anna")

		created, err := svc.Create(ctx, anna, listID, NewItem{
			ID: id, Name: "Mehl", Quantity: ptr(0.1), Unit: ptr(UnitKilogram), Note: ptr("Typ 405"),
		}, c)
		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		second, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Eier", Quantity: ptr(1.5)}, c)
		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}

		got, err := svc.Get(ctx, anna, id)
		if err != nil {
			t.Fatalf("Get() error = %v", err)
		}
		if got.ID != id || got.ListID != listID || got.Name != "Mehl" || got.Quantity == nil || *got.Quantity != 0.1 ||
			got.Unit == nil || *got.Unit != UnitKilogram || got.Note == nil || *got.Note != "Typ 405" || got.Checked {
			t.Errorf("Get() = %+v", got)
		}
		if got.CreatedBy == nil || *got.CreatedBy != anna || got.CreatedAt.IsZero() || got.ServerSeq == 0 {
			t.Errorf("Get() = %+v, want creator, time and server_seq", got)
		}
		if got.UpdatedBy == nil || *got.UpdatedBy != anna || !got.UpdatedAt.Equal(got.CreatedAt) {
			t.Errorf("Get() UpdatedBy=%v UpdatedAt=%v, want %v and %v", got.UpdatedBy, got.UpdatedAt, anna, got.CreatedAt)
		}
		for _, f := range []Field{FieldName, FieldQuantity, FieldUnit, FieldNote, FieldChecked, FieldList, FieldSortKey} {
			if got.Clocks[f] != c {
				t.Errorf("clock of %s = %q, want %q", f, got.Clocks[f], c)
			}
		}
		if second.ServerSeq <= created.ServerSeq {
			t.Errorf("server_seq = %d after %d, want it to grow", second.ServerSeq, created.ServerSeq)
		}

		if created.SortKey != "a0" || second.SortKey != "a1" {
			t.Errorf("sort keys = %q, %q, want a0 and a1 (appended)", created.SortKey, second.SortKey)
		}

		items, err := svc.ListForList(ctx, anna, listID)
		if err != nil || len(items) != 2 || items[0].ID != id || items[1].ID != second.ID {
			t.Errorf("ListForList() = %+v, %v, want mehl then eier", items, err)
		}
		if items[1].Unit != nil || items[1].Note != nil {
			t.Errorf("Eier = %+v, want no unit and no note", items[1])
		}
	})

	t.Run("a repeated create returns the stored item, a foreign ID is taken", func(t *testing.T) {
		anna, listID := newList(t, "repeat-anna")
		_, otherList := newList(t, "repeat-ben")
		id := newItemID(t)
		first, err := svc.Create(ctx, anna, listID, NewItem{ID: id, Name: "Mehl"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}

		again, err := svc.Create(ctx, anna, listID, NewItem{ID: id, Name: "Anders"}, clock(t, time.Minute, "anna"))
		if err != nil || again.Name != "Mehl" || again.ServerSeq != first.ServerSeq {
			t.Errorf("repeated Create() = %+v, %v, want the stored item", again, err)
		}

		// Ben creates in his own list with Anna's ID.
		ben := newTestUser(t, pool, "repeat-ben")
		_, err = svc.Create(ctx, ben, otherList, NewItem{ID: id, Name: "Fremd"}, clock(t, 0, "ben"))
		if !errors.Is(err, ErrIDTaken) {
			t.Errorf("Create() with a foreign ID error = %v, want %v", err, ErrIDTaken)
		}
		if _, err := repo.Create(ctx, Item{ID: id, ListID: listID, Name: "x", SortKey: "a0", Clocks: Clocks{}}); !errors.Is(err, ErrIDTaken) {
			t.Errorf("repo.Create() of an existing ID error = %v, want %v", err, ErrIDTaken)
		}
	})

	t.Run("only winning fields are written and the clocks are merged", func(t *testing.T) {
		anna, listID := newList(t, "update-anna")
		it, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Milch", Quantity: ptr(1.0), Unit: ptr(UnitLiter)}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}

		// Newer name, older quantity: the name changes, the quantity stays.
		if _, err := svc.Update(ctx, anna, it.ID, Change{Name: Some("Hafermilch")}, clock(t, 2*time.Minute, "ben")); err != nil {
			t.Fatal(err)
		}
		got, err := svc.Update(ctx, anna, it.ID, Change{Quantity: Some(ptr(9.0)), Name: Some("Veraltet")}, clock(t, time.Minute, "anna"))
		if err != nil {
			t.Fatal(err)
		}

		if got.Name != "Hafermilch" || *got.Quantity != 9 || *got.Unit != UnitLiter {
			t.Errorf("item = %q, %v, %v; want Hafermilch, 9, l", got.Name, *got.Quantity, *got.Unit)
		}
		if got.Clocks[FieldName] != clock(t, 2*time.Minute, "ben") ||
			got.Clocks[FieldQuantity] != clock(t, time.Minute, "anna") ||
			got.Clocks[FieldUnit] != clock(t, 0, "anna") {
			t.Errorf("clocks = %v, want name from ben, quantity from the second change, unit untouched", got.Clocks)
		}
		stored, err := svc.Get(ctx, anna, it.ID)
		if err != nil || stored.Name != got.Name || stored.ServerSeq != got.ServerSeq {
			t.Errorf("Get() = %+v, %v, want what Update returned", stored, err)
		}
	})

	t.Run("fields can be cleared and checking is stored with who and when", func(t *testing.T) {
		anna, listID := newList(t, "check-anna")
		it, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Milch", Quantity: ptr(1.0), Unit: ptr(UnitLiter), Note: ptr("bio")}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}

		cleared, err := svc.Update(ctx, anna, it.ID, Change{
			Quantity: Some[*float64](nil), Unit: Some[*Unit](nil), Note: Some[*string](nil), Checked: Some(true),
		}, clock(t, time.Minute, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		if cleared.Quantity != nil || cleared.Unit != nil || cleared.Note != nil {
			t.Errorf("item = %+v, want quantity, unit and note cleared", cleared)
		}
		if !cleared.Checked || cleared.CheckedBy == nil || *cleared.CheckedBy != anna || cleared.CheckedAt == nil {
			t.Errorf("item = %+v, want checked by anna with a time", cleared)
		}

		unchecked, err := svc.Update(ctx, anna, it.ID, Change{Checked: Some(false)}, clock(t, 2*time.Minute, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		if unchecked.Checked || unchecked.CheckedBy != nil || unchecked.CheckedAt != nil {
			t.Errorf("item = %+v, want unchecked with nobody and no time", unchecked)
		}
	})

	t.Run("updated_by and updated_at follow winning changes and anonymize on account deletion", func(t *testing.T) {
		anna, listID := newList(t, "updated-anna")
		ben := newTestUser(t, pool, "updated-ben")
		l, err := lists.Get(ctx, anna, listID)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, "INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'member')", l.GroupID, ben); err != nil {
			t.Fatalf("add ben to group: %v", err)
		}

		// Local service with controllable server time so UpdatedAt is exact.
		controlled := NewService(repo, lists, nil)
		stepTime := time.Now().UTC().Truncate(time.Microsecond)
		controlled.now = func() time.Time { return stepTime }

		created, err := controlled.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Milch"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		if created.UpdatedBy == nil || *created.UpdatedBy != anna || !created.UpdatedAt.Equal(created.CreatedAt) {
			t.Fatalf("Create() UpdatedBy=%v UpdatedAt=%v, want %v and %v", created.UpdatedBy, created.UpdatedAt, anna, created.CreatedAt)
		}

		// A losing update leaves updated_by and updated_at untouched.
		stepTime = stepTime.Add(time.Minute)
		lost, err := controlled.Update(ctx, ben, created.ID, Change{Name: Some("Alt")}, clock(t, -time.Minute, "ben"))
		if err != nil {
			t.Fatal(err)
		}
		if lost.UpdatedBy == nil || *lost.UpdatedBy != anna || !lost.UpdatedAt.Equal(created.UpdatedAt) {
			t.Errorf("losing Update() UpdatedBy=%v UpdatedAt=%v, want unchanged %v/%v", lost.UpdatedBy, lost.UpdatedAt, anna, created.UpdatedAt)
		}

		// Checking by Ben updates updated_by to Ben and updated_at to server time (matching checked_at).
		stepTime = stepTime.Add(time.Minute)
		checked, err := controlled.Update(ctx, ben, created.ID, Change{Checked: Some(true)}, clock(t, time.Minute, "ben"))
		if err != nil {
			t.Fatal(err)
		}
		if checked.UpdatedBy == nil || *checked.UpdatedBy != ben || !checked.UpdatedAt.Equal(stepTime) {
			t.Errorf("check Update() UpdatedBy=%v UpdatedAt=%v, want %v and %v", checked.UpdatedBy, checked.UpdatedAt, ben, stepTime)
		}
		if checked.CheckedAt == nil || !checked.UpdatedAt.Equal(*checked.CheckedAt) {
			t.Errorf("UpdatedAt=%v, CheckedAt=%v; want equal", checked.UpdatedAt, checked.CheckedAt)
		}

		// Deleting does not overwrite updated_by or updated_at.
		deleted, err := controlled.Delete(ctx, anna, created.ID)
		if err != nil {
			t.Fatal(err)
		}
		if deleted.UpdatedBy == nil || *deleted.UpdatedBy != ben || !deleted.UpdatedAt.Equal(stepTime) {
			t.Errorf("Delete() UpdatedBy=%v UpdatedAt=%v, want %v and %v", deleted.UpdatedBy, deleted.UpdatedAt, ben, stepTime)
		}

		// Removing checked items does not overwrite updated_by or updated_at.
		other, err := controlled.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Brot"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		stepTime = stepTime.Add(time.Minute)
		other, err = controlled.Update(ctx, ben, other.ID, Change{Checked: Some(true)}, clock(t, time.Minute, "ben"))
		if err != nil {
			t.Fatal(err)
		}
		removed, err := controlled.RemoveChecked(ctx, anna, listID, []uuid.UUID{other.ID})
		if err != nil || len(removed) != 1 {
			t.Fatalf("RemoveChecked() = %+v, %v", removed, err)
		}
		if removed[0].UpdatedBy == nil || *removed[0].UpdatedBy != ben || !removed[0].UpdatedAt.Equal(other.UpdatedAt) {
			t.Errorf("RemoveChecked() UpdatedBy=%v UpdatedAt=%v, want %v and %v", removed[0].UpdatedBy, removed[0].UpdatedAt, ben, other.UpdatedAt)
		}

		// Deleting Ben's account sets updated_by to NULL (ON DELETE SET NULL).
		if _, err := pool.Exec(ctx, "DELETE FROM users WHERE id = $1", ben); err != nil {
			t.Fatalf("delete user ben: %v", err)
		}
		afterDelete, err := repo.Get(ctx, created.ID)
		if err != nil {
			t.Fatalf("Get() after user delete: %v", err)
		}
		if afterDelete.UpdatedBy != nil {
			t.Errorf("UpdatedBy after user deletion = %v, want nil", afterDelete.UpdatedBy)
		}
		if !afterDelete.UpdatedAt.Equal(checked.UpdatedAt) {
			t.Errorf("UpdatedAt after user deletion = %v, want %v", afterDelete.UpdatedAt, checked.UpdatedAt)
		}
	})

	t.Run("delete leaves a tombstone that ignores later edits", func(t *testing.T) {
		anna, listID := newList(t, "delete-anna")
		keep, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Bleibt"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		gone, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Geht"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}

		tombstone, err := svc.Delete(ctx, anna, gone.ID)
		if err != nil || !tombstone.Deleted() || tombstone.ServerSeq <= gone.ServerSeq {
			t.Fatalf("Delete() = %+v, %v, want a tombstone with a larger server_seq", tombstone, err)
		}
		again, err := svc.Delete(ctx, anna, gone.ID)
		if err != nil || !again.DeletedAt.Equal(*tombstone.DeletedAt) || again.ServerSeq != tombstone.ServerSeq {
			t.Errorf("second Delete() = %+v, %v, want nothing changed", again, err)
		}

		after, err := svc.Update(ctx, anna, gone.ID, Change{Name: Some("Zombie")}, clock(t, time.Minute, "ben"))
		if err != nil || !after.Deleted() || after.Name != "Geht" {
			t.Errorf("Update() of a tombstone = %+v, %v, want it unchanged", after, err)
		}

		items, err := svc.ListForList(ctx, anna, listID)
		if err != nil || len(items) != 1 || items[0].ID != keep.ID {
			t.Errorf("ListForList() = %+v, %v, want only the kept item", items, err)
		}
	})

	t.Run("remove checked deletes the named checked items, each with its own server_seq", func(t *testing.T) {
		anna, listID := newList(t, "remove-anna")
		_, otherList := newList(t, "remove-ben")
		create := func(list uuid.UUID, name string, checked bool) Item {
			t.Helper()
			it, err := repo.Create(ctx, Item{ID: newItemID(t), ListID: list, Name: name, SortKey: "a0", Clocks: Clocks{}})
			if err != nil {
				t.Fatal(err)
			}
			if checked {
				if it, err = repo.Apply(ctx, it.ID, Update{Change: Change{Checked: Some(true)}, Clocks: Clocks{}}); err != nil {
					t.Fatal(err)
				}
			}
			return it
		}
		milk := create(listID, "Milch", true)
		bread := create(listID, "Brot", true)
		open := create(listID, "Offen", false)
		unnamed := create(listID, "Nicht genannt", true)
		foreign := create(otherList, "Fremd", true)

		got, err := svc.RemoveChecked(ctx, anna, listID, []uuid.UUID{milk.ID, bread.ID, open.ID, foreign.ID, newItemID(t)})
		if err != nil {
			t.Fatalf("RemoveChecked() error = %v", err)
		}

		if want := idsOf([]Item{milk, bread}); !slices.Equal(idsOf(got), want) {
			t.Fatalf("deleted %v, want %v", idsOf(got), want)
		}
		if got[0].ServerSeq == got[1].ServerSeq {
			t.Errorf("both tombstones have server_seq %d, want one each", got[0].ServerSeq)
		}
		for _, it := range got {
			if !it.Deleted() || it.ServerSeq <= foreign.ServerSeq {
				t.Errorf("%s = %+v, want a tombstone with a new server_seq", it.Name, it)
			}
		}
		left, err := svc.ListForList(ctx, anna, listID)
		if want := idsOf([]Item{open, unnamed}); err != nil || !slices.Equal(idsOf(left), want) {
			t.Errorf("ListForList() = %v, %v, want %v", idsOf(left), err, want)
		}
		if f, err := repo.Get(ctx, foreign.ID); err != nil || f.Deleted() {
			t.Errorf("item of another list = %+v, %v, want it kept", f, err)
		}

		// A retry deletes nothing new but answers the same tombstones (#338).
		again, err := svc.RemoveChecked(ctx, anna, listID, []uuid.UUID{milk.ID, bread.ID})
		if err != nil || !slices.Equal(idsOf(again), idsOf(got)) {
			t.Fatalf("second RemoveChecked() = %v, %v, want %v", idsOf(again), err, idsOf(got))
		}
		for _, it := range again {
			if i := slices.IndexFunc(got, func(g Item) bool { return g.ID == it.ID }); it.ServerSeq != got[i].ServerSeq {
				t.Errorf("%s: server_seq %d on the retry, want %d unchanged", it.Name, it.ServerSeq, got[i].ServerSeq)
			}
		}
	})

	// The code a client gets for this is ITEM_NOT_FOUND; it relies on that (#458).
	t.Run("the items of a deleted list are not found", func(t *testing.T) {
		anna, listID := newList(t, "deleted-list-anna")
		milk, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Milch"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, "DELETE FROM lists WHERE id = $1", listID); err != nil {
			t.Fatalf("delete list: %v", err)
		}

		if _, err := svc.RemoveChecked(ctx, anna, listID, []uuid.UUID{milk.ID}); !errors.Is(err, ErrNotFound) {
			t.Errorf("RemoveChecked() error = %v, want %v", err, ErrNotFound)
		}
		if _, err := svc.ListForList(ctx, anna, listID); !errors.Is(err, ErrNotFound) {
			t.Errorf("ListForList() error = %v, want %v", err, ErrNotFound)
		}
	})

	t.Run("tombstones are the deleted items of the list among the given IDs", func(t *testing.T) {
		_, listID := newList(t, "named-tombstones-anna")
		_, otherList := newList(t, "named-tombstones-ben")
		create := func(list uuid.UUID, name string, deleted bool) Item {
			t.Helper()
			it, err := repo.Create(ctx, Item{ID: newItemID(t), ListID: list, Name: name, SortKey: "a0", Clocks: Clocks{}})
			if err != nil {
				t.Fatal(err)
			}
			if deleted {
				if it, err = repo.MarkDeleted(ctx, it.ID); err != nil {
					t.Fatal(err)
				}
			}
			return it
		}
		gone := create(listID, "Weg", true)
		alive := create(listID, "Da", false)
		unnamed := create(listID, "Nicht genannt", true)
		foreign := create(otherList, "Fremd", true)

		got, err := repo.Tombstones(ctx, listID, []uuid.UUID{gone.ID, alive.ID, foreign.ID, newItemID(t)})
		if err != nil {
			t.Fatalf("Tombstones() error = %v", err)
		}
		if len(got) != 1 || got[0].ID != gone.ID || got[0].ServerSeq != gone.ServerSeq || !got[0].Deleted() {
			t.Errorf("Tombstones() = %+v, want only %s (not the alive, unnamed %s or foreign one)", got, gone.ID, unnamed.ID)
		}
		if got, err := repo.Tombstones(ctx, listID, nil); err != nil || len(got) != 0 {
			t.Errorf("Tombstones(no IDs) = %+v, %v, want nothing", got, err)
		}
	})

	// Two members press "remove" at the same moment. The rows are locked in
	// ID order, so neither waits for the other in a circle (a deadlock would
	// fail one of them), and each item is deleted exactly once.
	t.Run("concurrent remove checked deletes every item once", func(t *testing.T) {
		anna, listID := newList(t, "remove-race-anna")
		pub := &deletedPublisher{}
		pubSvc := NewService(repo, lists, pub)
		for round := range 10 {
			var ids []uuid.UUID
			for range 20 {
				it, err := repo.Create(ctx, Item{ID: newItemID(t), ListID: listID, Name: "x", SortKey: "a0", Clocks: Clocks{}})
				if err != nil {
					t.Fatal(err)
				}
				if _, err := repo.Apply(ctx, it.ID, Update{Change: Change{Checked: Some(true)}, Clocks: Clocks{}}); err != nil {
					t.Fatal(err)
				}
				ids = append(ids, it.ID)
			}
			reversed := slices.Clone(ids)
			slices.Reverse(reversed)

			var wg sync.WaitGroup
			start := make(chan struct{})
			results := make([][]Item, 2)
			for i, order := range [][]uuid.UUID{ids, reversed} {
				wg.Add(1)
				go func() {
					defer wg.Done()
					<-start
					got, err := pubSvc.RemoveChecked(ctx, anna, listID, order)
					if err != nil {
						t.Errorf("round %d: RemoveChecked() error = %v", round, err)
					}
					results[i] = got
				}()
			}
			close(start)
			wg.Wait()

			// Each call answers all tombstones; the events name each once.
			want := idsOf(itemsWithIDs(ids))
			for i, got := range results {
				if !slices.Equal(idsOf(got), want) {
					t.Fatalf("round %d: call %d answered %d items, want all %d", round, i, len(got), len(ids))
				}
			}
			if all := idsOf(pub.take()); !slices.Equal(all, want) {
				t.Fatalf("round %d: published %d deletions in total, want each of the %d once", round, len(all), len(ids))
			}
		}
	})

	t.Run("outsiders see nothing", func(t *testing.T) {
		anna, listID := newList(t, "access-anna")
		ben := newTestUser(t, pool, "access-ben")
		it, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Milch"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}

		if _, err := svc.Get(ctx, ben, it.ID); !errors.Is(err, ErrNotFound) {
			t.Errorf("Get() error = %v, want %v", err, ErrNotFound)
		}
		if _, err := svc.ListForList(ctx, ben, listID); !errors.Is(err, ErrNotFound) {
			t.Errorf("ListForList() error = %v, want %v", err, ErrNotFound)
		}
		if _, err := svc.Create(ctx, ben, listID, NewItem{ID: newItemID(t), Name: "x"}, clock(t, 0, "ben")); !errors.Is(err, ErrNotFound) {
			t.Errorf("Create() error = %v, want %v", err, ErrNotFound)
		}
		if _, err := svc.Update(ctx, ben, it.ID, Change{Name: Some("x")}, clock(t, time.Minute, "ben")); !errors.Is(err, ErrNotFound) {
			t.Errorf("Update() error = %v, want %v", err, ErrNotFound)
		}
		if _, err := svc.Delete(ctx, ben, it.ID); !errors.Is(err, ErrNotFound) {
			t.Errorf("Delete() error = %v, want %v", err, ErrNotFound)
		}
	})

	t.Run("the items of a group are those of its active lists", func(t *testing.T) {
		anna, first := newList(t, "group-anna")
		l, err := lists.Get(ctx, anna, first)
		if err != nil {
			t.Fatal(err)
		}
		second, err := lists.Create(ctx, anna, l.GroupID, "Baumarkt", "")
		if err != nil {
			t.Fatal(err)
		}
		archived, err := lists.Create(ctx, anna, l.GroupID, "Weihnachten", "")
		if err != nil {
			t.Fatal(err)
		}
		empty, err := lists.Create(ctx, anna, l.GroupID, "Leer", "")
		if err != nil {
			t.Fatal(err)
		}
		create := func(listID uuid.UUID, name string) Item {
			t.Helper()
			it, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: name}, clock(t, 0, "anna"))
			if err != nil {
				t.Fatal(err)
			}
			return it
		}
		milk := create(first, "Milch")
		nails := create(second.ID, "Nägel")
		create(archived.ID, "Kerzen")
		gone := create(first, "Mehl")
		if _, err := svc.Delete(ctx, anna, gone.ID); err != nil {
			t.Fatal(err)
		}
		if _, err := lists.Archive(ctx, anna, archived.ID); err != nil {
			t.Fatal(err)
		}
		// Another household's items stay out.
		ben, foreign := newList(t, "group-ben")
		if _, err := svc.Create(ctx, ben, foreign, NewItem{ID: newItemID(t), Name: "Käse"}, clock(t, 0, "ben")); err != nil {
			t.Fatal(err)
		}

		got, err := svc.ListForGroup(ctx, anna, l.GroupID)

		if err != nil {
			t.Fatalf("ListForGroup() error = %v", err)
		}
		items := got.Items
		if len(items) != 2 || items[0].ID != milk.ID || items[1].ID != nails.ID {
			t.Errorf("ListForGroup() = %+v, want Milch and Nägel, oldest first", items)
		}
		// The active lists are covered, the empty one too; the archived one is not.
		covered := map[uuid.UUID]bool{}
		for _, id := range got.ListIDs {
			covered[id] = true
		}
		if len(covered) != 3 || !covered[first] || !covered[second.ID] || !covered[empty.ID] || covered[archived.ID] {
			t.Errorf("ListForGroup() listIDs = %v, want the first, second and empty list", got.ListIDs)
		}
		if _, err := svc.ListForGroup(ctx, ben, l.GroupID); !errors.Is(err, ErrGroupNotFound) {
			t.Errorf("ListForGroup() for an outsider error = %v, want %v", err, ErrGroupNotFound)
		}
	})

	t.Run("the cleanup removes old tombstones only", func(t *testing.T) {
		anna, listID := newList(t, "tombstones-anna")
		create := func(name string) Item {
			t.Helper()
			it, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: name}, clock(t, 0, "anna"))
			if err != nil {
				t.Fatal(err)
			}
			return it
		}
		live, old, recent := create("Milch"), create("Mehl"), create("Eier")
		for _, it := range []Item{old, recent} {
			if _, err := svc.Delete(ctx, anna, it.ID); err != nil {
				t.Fatal(err)
			}
		}
		// Backdate one tombstone past the retention. Other subtests share
		// the database, so the count is not checked, only these items.
		if _, err := pool.Exec(ctx, "UPDATE items SET deleted_at = now() - interval '31 days' WHERE id = $1", old.ID); err != nil {
			t.Fatalf("backdate tombstone: %v", err)
		}

		if _, err := svc.DeleteOldTombstones(ctx); err != nil {
			t.Fatalf("DeleteOldTombstones() error = %v", err)
		}

		if _, err := repo.Get(ctx, old.ID); !errors.Is(err, ErrNotFound) {
			t.Errorf("Get() of the old tombstone error = %v, want %v", err, ErrNotFound)
		}
		if got, err := repo.Get(ctx, recent.ID); err != nil || !got.Deleted() {
			t.Errorf("Get() of the recent tombstone = %+v, %v, want it kept", got, err)
		}
		if got, err := repo.Get(ctx, live.ID); err != nil || got.Deleted() {
			t.Errorf("Get() of the live item = %+v, %v, want it kept", got, err)
		}
	})

	t.Run("deleting the list takes the items along", func(t *testing.T) {
		anna, listID := newList(t, "cascade-anna")
		it, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Milch"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		if err := lists.Delete(ctx, anna, listID); err != nil {
			t.Fatalf("delete list: %v", err)
		}
		if _, err := repo.Get(ctx, it.ID); !errors.Is(err, ErrNotFound) {
			t.Errorf("Get() after deleting the list error = %v, want %v", err, ErrNotFound)
		}
	})

	t.Run("a move writes list_id and merges the listId clock", func(t *testing.T) {
		anna, first := newList(t, "move-anna")
		l, err := lists.Get(ctx, anna, first)
		if err != nil {
			t.Fatal(err)
		}
		second, err := lists.Create(ctx, anna, l.GroupID, "Baumarkt", "")
		if err != nil {
			t.Fatal(err)
		}
		it, err := svc.Create(ctx, anna, first, NewItem{ID: newItemID(t), Name: "Schrauben"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		moveClock := clock(t, time.Minute, "anna")

		got, err := svc.Update(ctx, anna, it.ID, Change{ListID: Some(second.ID)}, moveClock)

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if got.ListID != second.ID || got.Clocks[FieldList] != moveClock || got.Clocks[FieldName] != clock(t, 0, "anna") {
			t.Errorf("Update() = %+v, want the second list and the listId clock next to the other clocks", got)
		}
		if got.ServerSeq <= it.ServerSeq || got.UpdatedBy == nil || *got.UpdatedBy != anna {
			t.Errorf("Update() = %+v, want a new server_seq and the mover as updater", got)
		}
		if old, err := svc.ListForList(ctx, anna, first); err != nil || len(old) != 0 {
			t.Errorf("ListForList(old) = %+v, %v, want none", old, err)
		}
		if moved, err := svc.ListForList(ctx, anna, second.ID); err != nil || len(moved) != 1 || moved[0].ID != it.ID {
			t.Errorf("ListForList(new) = %+v, %v, want the item", moved, err)
		}
		all, err := svc.ListForGroup(ctx, anna, l.GroupID)
		if err != nil || len(all.Items) != 1 || all.Items[0].ID != it.ID || all.Items[0].ListID != second.ID {
			t.Errorf("ListForGroup() = %+v, %v, want the item once, in the second list", all, err)
		}
	})

	t.Run("moving into an archived list is refused, out of one is allowed", func(t *testing.T) {
		anna, first := newList(t, "move-archived-anna")
		l, err := lists.Get(ctx, anna, first)
		if err != nil {
			t.Fatal(err)
		}
		archived, err := lists.Create(ctx, anna, l.GroupID, "Weihnachten", "")
		if err != nil {
			t.Fatal(err)
		}
		it, err := svc.Create(ctx, anna, first, NewItem{ID: newItemID(t), Name: "Kerzen"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := lists.Archive(ctx, anna, archived.ID); err != nil {
			t.Fatal(err)
		}

		_, err = svc.Update(ctx, anna, it.ID, Change{ListID: Some(archived.ID), Name: Some("Neu")}, clock(t, time.Minute, "anna"))

		if !errors.Is(err, ErrListArchived) {
			t.Fatalf("Update() into an archived list error = %v, want %v", err, ErrListArchived)
		}
		if stored, err := repo.Get(ctx, it.ID); err != nil || stored.ListID != first || stored.Name != "Kerzen" {
			t.Errorf("stored item = %+v, %v, want it untouched", stored, err)
		}

		// Archive the list the item is in: it can still move out.
		if _, err := lists.Unarchive(ctx, anna, archived.ID); err != nil {
			t.Fatal(err)
		}
		if _, err := lists.Archive(ctx, anna, first); err != nil {
			t.Fatal(err)
		}
		got, err := svc.Update(ctx, anna, it.ID, Change{ListID: Some(archived.ID)}, clock(t, 2*time.Minute, "anna"))
		if err != nil || got.ListID != archived.ID {
			t.Errorf("Update() out of an archived list = %+v, %v, want the item in the other list", got, err)
		}
	})

	t.Run("a target of another household is not found, also for a member of both", func(t *testing.T) {
		anna, first := newList(t, "move-foreign-anna")
		other, err := groups.Create(ctx, anna, "Büro")
		if err != nil {
			t.Fatal(err)
		}
		foreign, err := lists.Create(ctx, anna, other.ID, "Büro", "")
		if err != nil {
			t.Fatal(err)
		}
		ben, benList := newList(t, "move-foreign-ben")
		it, err := svc.Create(ctx, anna, first, NewItem{ID: newItemID(t), Name: "Kaffee"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}

		for name, target := range map[string]uuid.UUID{"own other household": foreign.ID, "not a member": benList, "unknown": newItemID(t)} {
			_, err := svc.Update(ctx, anna, it.ID, Change{ListID: Some(target)}, clock(t, time.Minute, "anna"))
			if !errors.Is(err, ErrListNotFound) {
				t.Errorf("%s: Update() error = %v, want %v", name, err, ErrListNotFound)
			}
		}
		if _, err := svc.Update(ctx, ben, it.ID, Change{ListID: Some(benList)}, clock(t, time.Minute, "ben")); !errors.Is(err, ErrNotFound) {
			t.Errorf("an outsider's Update() error = %v, want %v", err, ErrNotFound)
		}
	})

	// The service checks the target first; this is the rare case that the
	// list is deleted between that check and the write.
	t.Run("a move to a list that is gone is ErrListNotFound", func(t *testing.T) {
		anna, listID := newList(t, "move-gone-anna")
		it, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Milch"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}

		_, err = repo.Apply(ctx, it.ID, Update{
			Change: Change{ListID: Some(uuid.New())},
			Clocks: Clocks{FieldList: clock(t, time.Minute, "anna")},
		})

		if !errors.Is(err, ErrListNotFound) {
			t.Errorf("Apply() error = %v, want %v", err, ErrListNotFound)
		}
		if stored, err := repo.Get(ctx, it.ID); err != nil || stored.ListID != listID {
			t.Errorf("stored item = %+v, %v, want it in its list", stored, err)
		}
	})

	t.Run("remove checked on the old list skips a moved item", func(t *testing.T) {
		anna, first := newList(t, "move-remove-anna")
		l, err := lists.Get(ctx, anna, first)
		if err != nil {
			t.Fatal(err)
		}
		second, err := lists.Create(ctx, anna, l.GroupID, "Baumarkt", "")
		if err != nil {
			t.Fatal(err)
		}
		it, err := svc.Create(ctx, anna, first, NewItem{ID: newItemID(t), Name: "Schrauben"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := svc.Update(ctx, anna, it.ID, Change{Checked: Some(true), ListID: Some(second.ID)}, clock(t, time.Minute, "anna")); err != nil {
			t.Fatal(err)
		}

		removed, err := svc.RemoveChecked(ctx, anna, first, []uuid.UUID{it.ID})

		if err != nil || len(removed) != 0 {
			t.Errorf("RemoveChecked() = %+v, %v, want nothing: the item is in another list now", removed, err)
		}
		if stored, err := repo.Get(ctx, it.ID); err != nil || stored.Deleted() || stored.ListID != second.ID {
			t.Errorf("stored item = %+v, %v, want it alive in the second list", stored, err)
		}
	})

	t.Run("unknown items are not found", func(t *testing.T) {
		unknown := uuid.New()
		if _, err := repo.Get(ctx, unknown); !errors.Is(err, ErrNotFound) {
			t.Errorf("Get() error = %v, want %v", err, ErrNotFound)
		}
		if _, err := repo.Apply(ctx, unknown, Update{Clocks: Clocks{}}); !errors.Is(err, ErrNotFound) {
			t.Errorf("Apply() error = %v, want %v", err, ErrNotFound)
		}
		if _, err := repo.MarkDeleted(ctx, unknown); !errors.Is(err, ErrNotFound) {
			t.Errorf("MarkDeleted() error = %v, want %v", err, ErrNotFound)
		}
	})

	// Two devices change the same field at the same moment. The row lock
	// makes the second one merge against the first one's result, so the
	// newer clock wins whichever transaction runs first. Without the lock
	// both would read the old clock and the last write would win, even if
	// its clock is older. Repeated to give a missing lock a chance to show.
	t.Run("publishes only after the commit", func(t *testing.T) {
		anna, listID := newList(t, "publish-anna")
		pub := &storedSeqPublisher{
			repo:       NewPostgresRepository(pool),
			activities: activity.NewPostgresRepository(sqlcgen.New(pool)),
		}
		pubSvc := NewService(repo, lists, pub)
		it, err := pubSvc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Milch"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		updated, err := pubSvc.Update(ctx, anna, it.ID, Change{Name: Some("Hafermilch")}, clock(t, time.Minute, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		deleted, err := pubSvc.Delete(ctx, anna, it.ID)
		if err != nil {
			t.Fatal(err)
		}
		bread, err := pubSvc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Brot"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		checked, err := pubSvc.Update(ctx, anna, bread.ID, Change{Checked: Some(true)}, clock(t, time.Minute, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		removed, err := pubSvc.RemoveChecked(ctx, anna, listID, []uuid.UUID{checked.ID})
		if err != nil || len(removed) != 1 {
			t.Fatalf("RemoveChecked() = %+v, %v, want one tombstone", removed, err)
		}

		pub.mu.Lock()
		defer pub.mu.Unlock()
		if len(pub.storeErrs) != 0 {
			t.Fatalf("reading in the publisher failed: %v", pub.storeErrs)
		}
		want := []int64{it.ServerSeq, updated.ServerSeq, deleted.ServerSeq,
			bread.ServerSeq, checked.ServerSeq, removed[0].ServerSeq}
		if !slices.Equal(pub.published, want) {
			t.Errorf("published serverSeqs = %v, want %v (create, update, delete, create, check, remove checked)", pub.published, want)
		}
		if !slices.Equal(pub.stored, want) {
			t.Errorf("serverSeqs in the database at publishing = %v, want %v", pub.stored, want)
		}

		wantKinds := []activity.Kind{
			activity.KindAdded,
			activity.KindChanged,
			activity.KindDeleted,
			activity.KindAdded,
			activity.KindChecked,
			activity.KindCheckedRemoved,
		}
		if len(pub.publishedActivities) != len(wantKinds) {
			t.Fatalf("published %d activities, want %d", len(pub.publishedActivities), len(wantKinds))
		}
		for i, got := range pub.publishedActivities {
			if got.ID == uuid.Nil {
				t.Errorf("activity[%d].ID is nil", i)
			}
			if got.Kind != wantKinds[i] {
				t.Errorf("activity[%d].Kind = %q, want %q", i, got.Kind, wantKinds[i])
			}
			if !pub.storedActivityFound[i] {
				t.Errorf("activity[%d] ID %v was not visible in DB at publish time", i, got.ID)
			}
			if got.ActorName != "publish-anna" {
				t.Errorf("activity[%d].ActorName = %q, want %q", i, got.ActorName, "publish-anna")
			}
		}
	})

	t.Run("combined update publishes changed, checked, moved in reverse of REST order", func(t *testing.T) {
		anna, list1 := newList(t, "combined-order-anna")
		l1, err := lists.Get(ctx, anna, list1)
		if err != nil {
			t.Fatal(err)
		}
		l2, err := lists.Create(ctx, anna, l1.GroupID, "Baumarkt", list.IconHardware)
		if err != nil {
			t.Fatal(err)
		}
		actRepo := activity.NewPostgresRepository(sqlcgen.New(pool))
		pub := &storedSeqPublisher{
			repo:       NewPostgresRepository(pool),
			activities: actRepo,
		}
		pubSvc := NewService(repo, lists, pub)

		it, err := pubSvc.Create(ctx, anna, list1, NewItem{ID: newItemID(t), Name: "Milch"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		// Reset collected activities so we only inspect the combined Update.
		pub.mu.Lock()
		pub.publishedActivities = nil
		pub.storedActivityFound = nil
		pub.mu.Unlock()

		if _, err := pubSvc.Update(ctx, anna, it.ID, Change{
			Name:    Some("Hafermilch"),
			Checked: Some(true),
			ListID:  Some(l2.ID),
		}, clock(t, time.Minute, "anna")); err != nil {
			t.Fatalf("combined Update: %v", err)
		}

		pub.mu.Lock()
		published := slices.Clone(pub.publishedActivities)
		found := slices.Clone(pub.storedActivityFound)
		storeErrs := slices.Clone(pub.storeErrs)
		pub.mu.Unlock()

		if len(storeErrs) != 0 {
			t.Fatalf("reading in the publisher failed: %v", storeErrs)
		}
		wantPubKinds := []activity.Kind{activity.KindChanged, activity.KindChecked, activity.KindMoved}
		if len(published) != len(wantPubKinds) {
			t.Fatalf("published %d activities, want %d", len(published), len(wantPubKinds))
		}
		for i, got := range published {
			if got.ID == uuid.Nil || !found[i] {
				t.Errorf("published[%d] ID %v not visible in DB at publish time", i, got.ID)
			}
			if got.Kind != wantPubKinds[i] {
				t.Errorf("published[%d].Kind = %q, want %q", i, got.Kind, wantPubKinds[i])
			}
		}

		// REST returns newest first (ORDER BY created_at DESC, id DESC):
		// the three combined-update entries must appear in exact reverse order
		// (moved, checked, changed) with identical IDs so prepending live events
		// matches a REST reload.
		entries, err := actRepo.ListForGroup(ctx, l1.GroupID, nil, 10)
		if err != nil {
			t.Fatalf("ListForGroup: %v", err)
		}
		if len(entries) < 3 {
			t.Fatalf("ListForGroup returned %d entries, want at least 3", len(entries))
		}
		wantREST := []activity.Entry{published[2], published[1], published[0]}
		for i, want := range wantREST {
			if entries[i].ID != want.ID || entries[i].Kind != want.Kind {
				t.Errorf("REST entry[%d] = (%v, %q), want (%v, %q)", i, entries[i].ID, entries[i].Kind, want.ID, want.Kind)
			}
		}
	})

	t.Run("concurrent changes to one field: the newer clock wins", func(t *testing.T) {
		anna, listID := newList(t, "race-anna")
		for i := range 25 {
			it, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Start"}, clock(t, 0, "anna"))
			if err != nil {
				t.Fatal(err)
			}
			older, newer := clock(t, time.Minute, "anna"), clock(t, 2*time.Minute, "ben")

			var wg sync.WaitGroup
			start := make(chan struct{})
			for name, c := range map[string]HLC{"Aelter": older, "Neuer": newer} {
				wg.Add(1)
				go func() {
					defer wg.Done()
					<-start
					if _, err := svc.Update(ctx, anna, it.ID, Change{Name: Some(name)}, c); err != nil {
						t.Errorf("Update(%s) error = %v", name, err)
					}
				}()
			}
			close(start)
			wg.Wait()

			got, err := svc.Get(ctx, anna, it.ID)
			if err != nil {
				t.Fatal(err)
			}
			if got.Name != "Neuer" || got.Clocks[FieldName] != newer {
				t.Fatalf("round %d: name %q with clock %q, want Neuer with %q", i, got.Name, got.Clocks[FieldName], newer)
			}
		}
	})

	t.Run("item changes write activity entries atomically", func(t *testing.T) {
		anna := newTestUser(t, pool, "act-anna")
		g, err := groups.Create(ctx, anna, "ActGroup")
		if err != nil {
			t.Fatalf("create group: %v", err)
		}
		l1, err := lists.Create(ctx, anna, g.ID, "Supermarkt", list.IconSupermarket)
		if err != nil {
			t.Fatalf("create l1: %v", err)
		}
		l2, err := lists.Create(ctx, anna, g.ID, "Bäcker", list.IconBakery)
		if err != nil {
			t.Fatalf("create l2: %v", err)
		}

		// Perform create, check, move+rename, delete, and removeChecked.
		it1, err := svc.Create(ctx, anna, l1.ID, NewItem{ID: newItemID(t), Name: "Milch"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatalf("Create it1: %v", err)
		}
		if _, err := svc.Update(ctx, anna, it1.ID, Change{Checked: Some(true)}, clock(t, time.Minute, "anna")); err != nil {
			t.Fatalf("Check it1: %v", err)
		}
		if _, err := svc.Update(ctx, anna, it1.ID, Change{Name: Some("Hafermilch"), ListID: Some(l2.ID)}, clock(t, 2*time.Minute, "anna")); err != nil {
			t.Fatalf("Move+rename it1: %v", err)
		}
		if _, err := svc.Delete(ctx, anna, it1.ID); err != nil {
			t.Fatalf("Delete it1: %v", err)
		}

		it2, err := svc.Create(ctx, anna, l1.ID, NewItem{ID: newItemID(t), Name: "Brot"}, clock(t, 3*time.Minute, "anna"))
		if err != nil {
			t.Fatalf("Create it2: %v", err)
		}
		if _, err := svc.Update(ctx, anna, it2.ID, Change{Checked: Some(true)}, clock(t, 4*time.Minute, "anna")); err != nil {
			t.Fatalf("Check it2: %v", err)
		}
		if _, err := svc.RemoveChecked(ctx, anna, l1.ID, []uuid.UUID{it2.ID}); err != nil {
			t.Fatalf("RemoveChecked: %v", err)
		}

		actSvc := activity.NewService(activity.NewPostgresRepository(sqlcgen.New(pool)), groupRepo)
		page, err := actSvc.ListForGroup(ctx, anna, g.ID, "", 20)
		if err != nil {
			t.Fatalf("ListForGroup: %v", err)
		}
		// Newest first: checkedRemoved, checked, added (it2), deleted, moved, changed, checked, added (it1), listCreated (l2), listCreated (l1).
		wantKinds := []activity.Kind{
			activity.KindCheckedRemoved,
			activity.KindChecked,
			activity.KindAdded,
			activity.KindDeleted,
			activity.KindMoved,
			activity.KindChanged,
			activity.KindChecked,
			activity.KindAdded,
			activity.KindListCreated,
			activity.KindListCreated,
		}
		gotKinds := make([]activity.Kind, len(page.Entries))
		for i, e := range page.Entries {
			gotKinds[i] = e.Kind
		}
		if !slices.Equal(gotKinds, wantKinds) {
			t.Errorf("activity kinds = %v, want %v", gotKinds, wantKinds)
		}

		// Atomicity check: an error returned after Create inside InTx rolls back the item too.
		rolledBackID := newItemID(t)
		boom := errors.New("boom")
		err = repo.InTx(ctx, func(tx Repository) error {
			if _, err := tx.Create(ctx, Item{
				ID: rolledBackID, ListID: l1.ID, Name: "Rollback", SortKey: "a0", CreatedBy: &anna, Clocks: Clocks{},
			}); err != nil {
				return err
			}
			return boom
		})
		if !errors.Is(err, boom) {
			t.Fatalf("InTx error = %v, want boom", err)
		}
		if _, err := repo.Get(ctx, rolledBackID); !errors.Is(err, ErrNotFound) {
			t.Errorf("Get(rolledBackID) error = %v, want ErrNotFound", err)
		}
	})

	t.Run("items are ordered by sort key in byte order, equal keys by id", func(t *testing.T) {
		anna, listID := newList(t, "order-anna")
		l, err := lists.Get(ctx, anna, listID)
		if err != nil {
			t.Fatal(err)
		}
		// Created in a shuffled order; the C collation puts "Zz" before
		// "a0", a natural collation would not.
		keys := []string{"a1", "a0V", "Zz", "a0"}
		byKey := map[string]uuid.UUID{}
		for _, k := range keys {
			it, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: k, SortKey: Some(k)}, clock(t, 0, "anna"))
			if err != nil {
				t.Fatalf("Create(%q) error = %v", k, err)
			}
			byKey[k] = it.ID
		}
		// Two items with the same key: the ID decides, as the hex strings
		// compare.
		tieA, tieB := newItemID(t), newItemID(t)
		for _, id := range []uuid.UUID{tieB, tieA} {
			if _, err := svc.Create(ctx, anna, listID, NewItem{ID: id, Name: "tie", SortKey: Some("b00")}, clock(t, 0, "anna")); err != nil {
				t.Fatal(err)
			}
		}
		ties := []uuid.UUID{tieA, tieB}
		slices.SortFunc(ties, func(a, b uuid.UUID) int { return strings.Compare(a.String(), b.String()) })

		want := []uuid.UUID{byKey["Zz"], byKey["a0"], byKey["a0V"], byKey["a1"], ties[0], ties[1]}
		got, err := svc.ListForList(ctx, anna, listID)
		if err != nil || !slices.Equal(idsInOrder(got), want) {
			t.Errorf("ListForList() = %v, %v, want %v", idsInOrder(got), err, want)
		}
		group, err := svc.ListForGroup(ctx, anna, l.GroupID)
		if err != nil || !slices.Equal(idsInOrder(group.Items), want) {
			t.Errorf("ListForGroup() = %v, %v, want %v", idsInOrder(group.Items), err, want)
		}
	})

	t.Run("max sort key counts checked items and ignores tombstones", func(t *testing.T) {
		anna, listID := newList(t, "max-anna")
		if got, err := repo.MaxSortKey(ctx, listID); err != nil || got != "" {
			t.Errorf("MaxSortKey(empty list) = %q, %v, want \"\"", got, err)
		}
		checked, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Brot", SortKey: Some("a5")}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := svc.Update(ctx, anna, checked.ID, Change{Checked: Some(true)}, clock(t, time.Minute, "anna")); err != nil {
			t.Fatal(err)
		}
		gone, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Käse", SortKey: Some("b00")}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := svc.Delete(ctx, anna, gone.ID); err != nil {
			t.Fatal(err)
		}

		if got, err := repo.MaxSortKey(ctx, listID); err != nil || got != "a5" {
			t.Errorf("MaxSortKey() = %q, %v, want a5", got, err)
		}
		appended, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Milch"}, clock(t, 0, "anna"))
		if err != nil || appended.SortKey != "a6" {
			t.Errorf("Create() without a key = %q, %v, want a6", appended.SortKey, err)
		}
	})

	t.Run("a reorder writes sort_key and its clock, a move without a key appends", func(t *testing.T) {
		anna, first := newList(t, "reorder-anna")
		l, err := lists.Get(ctx, anna, first)
		if err != nil {
			t.Fatal(err)
		}
		second, err := lists.Create(ctx, anna, l.GroupID, "Baumarkt", "")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := svc.Create(ctx, anna, second.ID, NewItem{ID: newItemID(t), Name: "Nägel", SortKey: Some("a3")}, clock(t, 0, "anna")); err != nil {
			t.Fatal(err)
		}
		it, err := svc.Create(ctx, anna, first, NewItem{ID: newItemID(t), Name: "Schrauben"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		reorder := clock(t, time.Minute, "anna")

		got, err := svc.Update(ctx, anna, it.ID, Change{SortKey: Some("Zz")}, reorder)
		if err != nil || got.SortKey != "Zz" || got.Clocks[FieldSortKey] != reorder || got.ServerSeq <= it.ServerSeq {
			t.Errorf("reorder = %+v, %v, want key Zz, its clock and a new server_seq", got, err)
		}

		move := clock(t, 2*time.Minute, "anna")
		got, err = svc.Update(ctx, anna, it.ID, Change{ListID: Some(second.ID)}, move)
		if err != nil || got.ListID != second.ID || got.SortKey != "a4" || got.Clocks[FieldSortKey] != move {
			t.Errorf("move = %+v, %v, want the second list, key a4 and the move's clock", got, err)
		}
		if stored, err := repo.Get(ctx, it.ID); err != nil || stored.SortKey != "a4" {
			t.Errorf("stored = %+v, %v, want key a4", stored, err)
		}
	})

	t.Run("the column checks keys and defaults to a0", func(t *testing.T) {
		anna, listID := newList(t, "column-anna")
		it, err := svc.Create(ctx, anna, listID, NewItem{ID: newItemID(t), Name: "Milch"}, clock(t, 0, "anna"))
		if err != nil {
			t.Fatal(err)
		}
		for _, bad := range []string{"", "a", "a b", "aä", "a0" + strings.Repeat("V", fracindex.MaxLength-1)} {
			if _, err := pool.Exec(ctx, `UPDATE items SET sort_key = $1 WHERE id = $2`, bad, it.ID); err == nil {
				t.Errorf("sort_key %q was accepted, want a check violation", bad)
			}
		}
		// The previous backend inserts without the column (rollback).
		old := newItemID(t)
		if _, err := pool.Exec(ctx, `INSERT INTO items (id, list_id, name) VALUES ($1, $2, 'Alt')`, old, listID); err != nil {
			t.Fatal(err)
		}
		if got, err := repo.Get(ctx, old); err != nil || got.SortKey != "a0" {
			t.Errorf("item inserted without a key = %q, %v, want a0", got.SortKey, err)
		}
	})
}

// idsInOrder returns the IDs of the items in their order (idsOf sorts them).
func idsInOrder(items []Item) []uuid.UUID {
	ids := make([]uuid.UUID, len(items))
	for i, it := range items {
		ids[i] = it.ID
	}
	return ids
}

// TestMigration00012Backfill checks that the migration gives existing items
// the keys of their previous order, exactly the ones appending with
// fracindex.KeyBetween makes.
func TestMigration00012Backfill(t *testing.T) {
	pool := dbtest.NewEmptyPool(t)
	ctx := context.Background()

	sqlDB := stdlib.OpenDBFromPool(pool)
	t.Cleanup(func() { _ = sqlDB.Close() })
	provider, err := goose.NewProvider(goose.DialectPostgres, sqlDB, migrations.FS)
	if err != nil {
		t.Fatalf("create migration provider: %v", err)
	}
	// Version 11 is the schema just before 00012_item_sort_key.sql.
	if _, err := provider.UpTo(ctx, 11); err != nil {
		t.Fatalf("UpTo(11): %v", err)
	}

	// Raw SQL instead of newTestUser: the current user queries need columns
	// that later migrations add.
	var anna uuid.UUID
	if err := pool.QueryRow(ctx, `INSERT INTO users (google_sub, email, display_name)
		VALUES ('test-backfill-anna', 'backfill-anna@example.com', 'backfill-anna') RETURNING id`).Scan(&anna); err != nil {
		t.Fatalf("create user: %v", err)
	}
	g, err := group.NewService(group.NewPostgresRepository(pool), nil).Create(ctx, anna, "WG")
	if err != nil {
		t.Fatalf("create group: %v", err)
	}
	queries := sqlcgen.New(pool)
	newRawList := func(name string) uuid.UUID {
		t.Helper()
		l, err := queries.CreateList(ctx, sqlcgen.CreateListParams{GroupID: g.ID, Name: name, Icon: "general"})
		if err != nil {
			t.Fatalf("create list %s: %v", name, err)
		}
		return l.ID
	}
	long, short := newRawList("Supermarkt"), newRawList("Baumarkt")

	// The long list: 4000 items one second apart, so the keys run through
	// a0..az, b00..bzz and into c000.. (the backfill handles all three).
	// Item 10 and 11 share their created_at: the ID decides. Item 5 is a
	// tombstone and gets a key too.
	base := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
	if _, err := pool.Exec(ctx, `
		INSERT INTO items (id, list_id, name, created_at, deleted_at)
		SELECT gen_random_uuid(), $1, 'Artikel ' || n,
		       $2::timestamptz + make_interval(secs => CASE WHEN n = 11 THEN 10 ELSE n END),
		       CASE WHEN n = 5 THEN now() END
		FROM generate_series(0, 3999) AS n`, long, base); err != nil {
		t.Fatalf("insert long list: %v", err)
	}
	// The short list starts at a0 again, in reverse order of insertion.
	for n := range 3 {
		if _, err := pool.Exec(ctx, `INSERT INTO items (id, list_id, name, created_at) VALUES ($1, $2, 'x', $3)`,
			uuid.New(), short, base.Add(time.Duration(3-n)*time.Hour)); err != nil {
			t.Fatalf("insert short list: %v", err)
		}
	}

	if _, err := provider.UpTo(ctx, 12); err != nil {
		t.Fatalf("UpTo(12): %v", err)
	}

	for _, tc := range []struct {
		name   string
		listID uuid.UUID
		count  int
	}{
		{"long list", long, 4000},
		{"short list", short, 3},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// The previous order, tombstones included.
			rows, err := pool.Query(ctx, `SELECT sort_key FROM items WHERE list_id = $1 ORDER BY created_at, id`, tc.listID)
			if err != nil {
				t.Fatal(err)
			}
			got, err := pgx.CollectRows(rows, pgx.RowTo[string])
			if err != nil {
				t.Fatal(err)
			}
			want := make([]string, 0, tc.count)
			last := ""
			for range tc.count {
				if last, err = fracindex.KeyBetween(last, ""); err != nil {
					t.Fatal(err)
				}
				want = append(want, last)
			}
			if !slices.Equal(got, want) {
				for i := range min(len(got), len(want)) {
					if got[i] != want[i] {
						t.Fatalf("key %d = %q, want %q (%d keys, want %d)", i, got[i], want[i], len(got), len(want))
					}
				}
				t.Fatalf("got %d keys, want %d", len(got), len(want))
			}
		})
	}
	// Spot checks of the boundaries, so a reader sees what the chain is.
	var b00 string
	if err := pool.QueryRow(ctx, `SELECT sort_key FROM items WHERE list_id = $1 ORDER BY created_at, id OFFSET 62 LIMIT 1`, long).Scan(&b00); err != nil || b00 != "b00" {
		t.Errorf("key 62 = %q, %v, want b00", b00, err)
	}

	// A reordered item carries a sortKey clock; going down removes it with
	// the column, so a later Up starts without stale clocks.
	if _, err := pool.Exec(ctx, `
		UPDATE items SET field_clocks = field_clocks || '{"sortKey": "0000019a2b3c4d5e-0000-anna", "name": "0000019a2b3c4d5e-0000-anna"}'
		WHERE list_id = $1`, short); err != nil {
		t.Fatalf("set clocks: %v", err)
	}
	if _, err := provider.DownTo(ctx, 11); err != nil {
		t.Fatalf("DownTo(11): %v", err)
	}
	var withSortClock, withNameClock int
	if err := pool.QueryRow(ctx, `
		SELECT count(*) FILTER (WHERE field_clocks ? 'sortKey'), count(*) FILTER (WHERE field_clocks ? 'name')
		FROM items`).Scan(&withSortClock, &withNameClock); err != nil {
		t.Fatal(err)
	}
	if withSortClock != 0 || withNameClock != 3 {
		t.Errorf("after Down: %d items with a sortKey clock, %d with a name clock; want 0 and 3", withSortClock, withNameClock)
	}
}
