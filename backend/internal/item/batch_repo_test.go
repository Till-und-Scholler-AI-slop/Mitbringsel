package item

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/activity"
	"tuolino/internal/group"
	"tuolino/internal/list"
	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/platform/db/sqlcgen"
)

// batchTimeout ends a test whose transactions wait for each other forever.
const batchTimeout = 30 * time.Second

// batchDB is a real database with the services a batch needs.
type batchDB struct {
	pool   *pgxpool.Pool
	groups *group.PostgresRepository
	lists  *list.Service
	repo   *PostgresRepository
	svc    *Service
	pub    *recordingPublisher
}

// recordingPublisher collects what is published; requests run concurrently.
type recordingPublisher struct {
	noPublisher

	mu         sync.Mutex
	items      [][]Item
	activities []activity.Entry
}

func (p *recordingPublisher) ItemsChanged(_ context.Context, _, _ uuid.UUID, items []Item) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.items = append(p.items, items)
}

func (p *recordingPublisher) ActivityCreated(_ context.Context, entry activity.Entry) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.activities = append(p.activities, entry)
}

// take returns what was published so far and starts over.
func (p *recordingPublisher) take() ([][]Item, []activity.Entry) {
	p.mu.Lock()
	defer p.mu.Unlock()
	items, activities := p.items, p.activities
	p.items, p.activities = nil, nil
	return items, activities
}

func newBatchDB(t *testing.T) batchDB {
	t.Helper()
	pool := dbtest.NewPool(t)
	d := batchDB{pool: pool, groups: group.NewPostgresRepository(pool), repo: NewPostgresRepository(pool), pub: &recordingPublisher{}}
	d.lists = list.NewService(list.NewPostgresRepository(pool), d.groups, nil)
	d.svc = NewService(d.repo, d.lists, d.pub)
	return d
}

// household makes a group with a list; the first user is the owner.
func (d batchDB) household(t *testing.T, users ...uuid.UUID) (groupID, listID uuid.UUID) {
	t.Helper()
	ctx := context.Background()
	g, err := group.NewService(d.groups, nil).Create(ctx, users[0], "WG")
	if err != nil {
		t.Fatalf("create group: %v", err)
	}
	for _, u := range users[1:] {
		if err := d.groups.AddMember(ctx, g.ID, u, group.RoleMember); err != nil {
			t.Fatalf("add member: %v", err)
		}
	}
	l, err := d.lists.Create(ctx, users[0], g.ID, "Supermarkt", "")
	if err != nil {
		t.Fatalf("create list: %v", err)
	}
	return g.ID, l.ID
}

func (d batchDB) recipe(t *testing.T, author uuid.UUID, visibility, title string) uuid.UUID {
	t.Helper()
	id := newRawRecipe(t, d.pool, author)
	d.exec(t, `UPDATE recipes SET visibility = $2, title = $3 WHERE id = $1`, id, visibility, title)
	return id
}

func (d batchDB) exec(t *testing.T, sql string, args ...any) {
	t.Helper()
	if _, err := d.pool.Exec(context.Background(), sql, args...); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
}

func (d batchDB) count(t *testing.T, sql string, args ...any) int {
	t.Helper()
	var n int
	if err := d.pool.QueryRow(context.Background(), sql, args...).Scan(&n); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
	return n
}

// entries returns how many recipeAdded activities the group has.
func (d batchDB) entries(t *testing.T, groupID uuid.UUID) int {
	t.Helper()
	return d.count(t, `SELECT count(*) FROM activity_entries WHERE group_id = $1 AND kind = 'recipeAdded'`, groupID)
}

// uses returns the use_count of a name in the history, 0 for none.
func (d batchDB) uses(t *testing.T, groupID uuid.UUID, name string) int {
	t.Helper()
	return d.count(t, `SELECT COALESCE(max(use_count), 0) FROM item_history
		WHERE group_id = $1 AND normalized_name = item_history_key($2)`, groupID, name)
}

// create stores an item with 500 g through the service, one minute ago.
func (d batchDB) create(t *testing.T, actor, listID uuid.UUID, name string) Item {
	t.Helper()
	it, err := d.svc.Create(context.Background(), actor, listID,
		NewItem{ID: newItemID(t), Name: name, Quantity: ptr(500.0), Unit: ptr(UnitGram)},
		mustHLC(t, time.Now().Add(-time.Minute), 0, "anna"))
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	return it
}

func newBatchItem(t *testing.T, name string) NewItem {
	t.Helper()
	return NewItem{ID: newItemID(t), Name: name, Quantity: ptr(200.0), Unit: ptr(UnitGram)}
}

func raiseTo(t *testing.T, it Item, total float64) BatchUpdate {
	t.Helper()
	return BatchUpdate{ItemID: it.ID, Quantity: total, Unit: ptr(UnitGram), Fallback: newBatchItem(t, it.Name)}
}

// together runs the functions at the same moment and waits for all of them.
func together(fns ...func()) {
	var wg sync.WaitGroup
	start := make(chan struct{})
	for _, fn := range fns {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			fn()
		}()
	}
	close(start)
	wg.Wait()
}

func TestAddBatch_database(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	anna, ben := newTestUser(t, d.pool, "anna"), newTestUser(t, d.pool, "ben")
	now := func(t *testing.T) HLC { return mustHLC(t, time.Now(), 0, "anna") }

	t.Run("stores items, reference, activity and history, and answers what is stored", func(t *testing.T) {
		groupID, listID := d.household(t, anna, ben)
		recipeID := d.recipe(t, ben, "households", "Lasagne")
		flour, sugar := d.create(t, anna, listID, "Mehl"), d.create(t, anna, listID, "Zucker")
		if _, err := d.svc.Delete(ctx, anna, sugar.ID); err != nil {
			t.Fatal(err)
		}
		d.pub.take()
		raiseFlour := raiseTo(t, flour, 700)
		raiseFlour.Note = &NoteChange{To: ptr("200 g für Lasagne")}
		batch := Batch{RecipeID: recipeID, Creates: []NewItem{newBatchItem(t, "Eier")}, Updates: []BatchUpdate{raiseFlour, raiseTo(t, sugar, 700)}}

		got, err := d.svc.AddBatch(ctx, anna, listID, batch, now(t))
		if err != nil {
			t.Fatalf("AddBatch() error = %v", err)
		}

		if len(got.Items) != 3 || len(got.Deleted) != 1 || got.Deleted[0].ID != sugar.ID {
			t.Fatalf("AddBatch() = %+v, want eggs, flour, the fallback for sugar and the deleted sugar", got)
		}
		eggs, raised, fallback := got.Items[0], got.Items[1], got.Items[2]
		requireAmount(t, raised, 700, ptr(UnitGram))
		requireAmount(t, fallback, 200, ptr(UnitGram))
		if !equalPtr(raised.Note, ptr("200 g für Lasagne")) || raised.RecipeID != nil || raised.ServerSeq <= flour.ServerSeq {
			t.Errorf("flour = %+v", raised)
		}
		if !equalPtr(eggs.RecipeID, &recipeID) || !equalPtr(fallback.RecipeID, &recipeID) || eggs.SortKey <= flour.SortKey {
			t.Errorf("new items = %+v, %+v", eggs, fallback)
		}
		for _, it := range got.Items {
			stored, err := d.repo.Get(ctx, it.ID)
			if err != nil || stored.ServerSeq != it.ServerSeq || !equalPtr(stored.RecipeID, it.RecipeID) || !equalPtr(stored.Quantity, it.Quantity) {
				t.Errorf("stored %+v, %v; answered %+v", stored, err, it)
			}
		}
		events, activities := d.pub.take()
		if len(events) != 1 || len(events[0]) != 3 || len(activities) != 1 {
			t.Fatalf("%d events, %d activities published, want 1 (with 3 items) and 1", len(events), len(activities))
		}
		page, err := activity.NewPostgresRepository(sqlcgen.New(d.pool)).ListForGroup(ctx, groupID, nil, 1)
		if err != nil || len(page) != 1 || page[0].ID != activities[0].ID || page[0].Kind != activity.KindRecipeAdded ||
			!equalPtr(page[0].Detail.Count, ptr(3)) || !equalPtr(page[0].Detail.RecipeID, &recipeID) || !equalPtr(page[0].Detail.RecipeName, ptr("Lasagne")) {
			t.Errorf("stored activity = %+v, %v; published %+v", page, err, activities)
		}
		if n := d.uses(t, groupID, "Mehl"); n != 2 {
			t.Errorf("use_count of Mehl = %d, want 2", n)
		}

		again, err := d.svc.AddBatch(ctx, anna, listID, batch, now(t))
		if err != nil || len(again.Items) != 3 || len(again.Deleted) != 1 || again.Items[1].ServerSeq != raised.ServerSeq {
			t.Errorf("repeated AddBatch() = %+v, %v, want the same answer", again, err)
		}
		if events, activities := d.pub.take(); len(events) != 0 || len(activities) != 0 || d.entries(t, groupID) != 1 || d.uses(t, groupID, "Mehl") != 2 {
			t.Error("the repeat published, recorded or counted something")
		}
	})

	t.Run("a failure in the middle leaves nothing behind", func(t *testing.T) {
		groupID, listID := d.household(t, anna)
		_, foreignList := d.household(t, ben)
		foreign, flour := d.create(t, ben, foreignList, "Fremd"), d.create(t, anna, listID, "Mehl")
		d.pub.take()
		taken := newBatchItem(t, "Salz")
		taken.ID = foreign.ID
		batch := Batch{Creates: []NewItem{newBatchItem(t, "Eier"), taken}, Updates: []BatchUpdate{raiseTo(t, flour, 700)}}

		if _, err := d.svc.AddBatch(ctx, anna, listID, batch, now(t)); !errors.Is(err, ErrIDTaken) {
			t.Fatalf("AddBatch() error = %v, want %v", err, ErrIDTaken)
		}
		items, err := d.svc.ListForList(ctx, anna, listID)
		if err != nil || len(items) != 1 || items[0].ServerSeq != flour.ServerSeq {
			t.Errorf("items = %+v, %v, want only the unchanged flour", items, err)
		}
		if events, _ := d.pub.take(); len(events) != 0 || d.entries(t, groupID) != 0 || d.uses(t, groupID, "Eier") != 0 {
			t.Error("the refused batch published, recorded or counted something")
		}
	})

	t.Run("an item of another household is neither shown nor changed", func(t *testing.T) {
		_, listID := d.household(t, anna)
		_, foreignList := d.household(t, ben)
		foreign := d.create(t, ben, foreignList, "Geheim")

		got, err := d.svc.AddBatch(ctx, anna, listID, Batch{Updates: []BatchUpdate{raiseTo(t, foreign, 700)}}, now(t))
		if err != nil || len(got.Items) != 1 || got.Items[0].ID == foreign.ID || len(got.Deleted) != 0 {
			t.Errorf("AddBatch() = %+v, %v, want only the fallback", got, err)
		}
		if stored, err := d.repo.Get(ctx, foreign.ID); err != nil || stored.ServerSeq != foreign.ServerSeq {
			t.Errorf("foreign item = %+v, %v, want it unchanged", stored, err)
		}
	})

	// PostgreSQL refuses a deletion that changes an item twice while its
	// recipe goes in the same statement (account.Service.Delete works around
	// that). Nothing else that can be deleted does so.
	t.Run("the recipe, the list and the household can be deleted afterwards", func(t *testing.T) {
		groups := group.NewService(d.groups, nil)
		groupID, listID := d.household(t, anna, ben)
		recipeID := d.recipe(t, ben, "households", "Lasagne")
		// ben is every author of the items, and the author of the recipe.
		put := func(listID uuid.UUID) Item {
			t.Helper()
			batch := Batch{RecipeID: recipeID, Creates: []NewItem{newBatchItem(t, "Eier")}, Updates: []BatchUpdate{raiseTo(t, d.create(t, ben, listID, "Mehl"), 700)}}
			got, err := d.svc.AddBatch(ctx, ben, listID, batch, now(t))
			if err != nil || len(got.Items) != 2 {
				t.Fatalf("AddBatch() = %+v, %v", got, err)
			}
			checked, err := d.svc.Update(ctx, ben, got.Items[0].ID, Change{Checked: Some(true)}, now(t))
			if err != nil || !equalPtr(checked.RecipeID, &recipeID) {
				t.Fatalf("check eggs = %+v, %v", checked, err)
			}
			return checked
		}

		other, err := d.lists.Create(ctx, anna, groupID, "Baumarkt", "")
		if err != nil {
			t.Fatal(err)
		}
		put(other.ID)
		if err := d.lists.Delete(ctx, anna, other.ID); err != nil {
			t.Errorf("delete list: %v", err)
		}
		eggs := put(listID)
		if err := groups.RemoveMember(ctx, ben, groupID, ben); err != nil {
			t.Errorf("leave household: %v", err)
		}
		d.exec(t, `DELETE FROM recipes WHERE id = $1`, recipeID)
		if stored, err := d.repo.Get(ctx, eggs.ID); err != nil || stored.RecipeID != nil || !equalPtr(stored.CreatedBy, &ben) {
			t.Errorf("eggs = %+v, %v, want them without a recipe", stored, err)
		}

		groupID, listID = d.household(t, ben)
		recipeID = d.recipe(t, ben, "private", "Lasagne")
		put(listID)
		if err := groups.Delete(ctx, ben, groupID); err != nil {
			t.Errorf("delete household: %v", err)
		}
	})

	t.Run("an item moved while the batch waits for it is still found", func(t *testing.T) {
		groupID, listID := d.household(t, anna)
		other, err := d.lists.Create(ctx, anna, groupID, "Baumarkt", "")
		if err != nil {
			t.Fatal(err)
		}
		flour := d.create(t, anna, listID, "Mehl")

		tx, err := d.pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if _, err := tx.Exec(ctx, `UPDATE items SET list_id = $1 WHERE id = $2`, other.ID, flour.ID); err != nil {
			t.Fatal(err)
		}
		type answer struct {
			got BatchResult
			err error
		}
		done := make(chan answer, 1)
		clock, batch := now(t), Batch{Updates: []BatchUpdate{raiseTo(t, flour, 700)}}
		go func() {
			got, err := d.svc.AddBatch(ctx, anna, listID, batch, clock)
			done <- answer{got, err}
		}()
		d.waitForLock(t)
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		a := <-done
		if a.err != nil || len(a.got.Items) != 2 || a.got.Items[0].ID != flour.ID || a.got.Items[0].ListID != other.ID {
			t.Fatalf("AddBatch() = %+v, %v, want the moved flour and the fallback", a.got, a.err)
		}
		requireAmount(t, a.got.Items[0], 500, ptr(UnitGram))
		requireAmount(t, a.got.Items[1], 200, ptr(UnitGram))
	})
}

// at returns the service at another server time, with the same database and
// publisher.
func (d batchDB) at(now time.Time) *Service {
	s := NewService(d.repo, d.lists, d.pub)
	s.now = func() time.Time { return now }
	return s
}

// TestAddBatch_repeatedLater sends a batch again after the answer got lost,
// with something happening in between. It must not matter how wrong the clock
// of the device is or how long the second attempt takes.
func TestAddBatch_repeatedLater(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), batchTimeout)
	defer cancel()
	anna, ben := newTestUser(t, d.pool, "anna"), newTestUser(t, d.pool, "ben")
	start := time.Now()

	// Ben is at the list 30 seconds after the first attempt, with a right
	// clock.
	bensTime := start.Add(30 * time.Second)
	change := func(c Change) func(t *testing.T, listID uuid.UUID, flour Item) {
		return func(t *testing.T, _ uuid.UUID, flour Item) {
			t.Helper()
			if _, err := d.at(bensTime).Update(ctx, ben, flour.ID, c, mustHLC(t, bensTime, 0, "ben")); err != nil {
				t.Fatal(err)
			}
		}
	}
	checks := change(Change{Checked: Some(true)})

	for _, tc := range []struct {
		name    string
		ahead   time.Duration
		between func(t *testing.T, listID uuid.UUID, flour Item)
		later   time.Duration
		// want is the amount of the flour in the end.
		want float64
	}{
		{"10 min ahead, checked, again after 1 min", 10 * time.Minute, checks, time.Minute, 700},
		{"10 min ahead, checked, again after 6 min", 10 * time.Minute, checks, 6 * time.Minute, 700},
		{"6 min ahead, checked, again after 61 s", 6 * time.Minute, checks, 61 * time.Second, 700},
		{"3 h ahead, checked, again after 4 h", 3 * time.Hour, checks, 4 * time.Hour, 700},
		{"3 h ahead, changed and checked, again after 1 min", 3 * time.Hour,
			change(Change{Quantity: Some(ptr(900.0)), Checked: Some(true)}), time.Minute, 900},
		{"3 h ahead, raised by another recipe, again after 1 min", 3 * time.Hour,
			func(t *testing.T, listID uuid.UUID, flour Item) {
				t.Helper()
				if _, err := d.at(bensTime).AddBatch(ctx, ben, listID, Batch{Updates: []BatchUpdate{raiseTo(t, flour, 900)}}, mustHLC(t, bensTime, 0, "ben")); err != nil {
					t.Fatal(err)
				}
			}, time.Minute, 900},
		{"right clock, checked, again after 6 min", 0, checks, 6 * time.Minute, 700},
	} {
		t.Run(tc.name, func(t *testing.T) {
			groupID, listID := d.household(t, anna, ben)
			flour := d.create(t, anna, listID, "Mehl")
			batch, clock := Batch{Updates: []BatchUpdate{raiseTo(t, flour, 700)}}, mustHLC(t, start.Add(tc.ahead), 0, "anna")
			first, err := d.at(start).AddBatch(ctx, anna, listID, batch, clock)
			if err != nil {
				t.Fatalf("AddBatch() error = %v", err)
			}
			requireAmount(t, first.Items[0], 700, ptr(UnitGram))
			tc.between(t, listID, flour)
			before, err := d.repo.Get(ctx, flour.ID)
			if err != nil {
				t.Fatal(err)
			}
			entries, uses := d.entries(t, groupID), d.uses(t, groupID, "Mehl")
			d.pub.take()

			second, err := d.at(start.Add(tc.later)).AddBatch(ctx, anna, listID, batch, clock)

			if err != nil || len(second.Items) != 1 || second.Items[0].ServerSeq != before.ServerSeq || len(second.Deleted) != 0 {
				t.Fatalf("repeated AddBatch() = %+v, %v, want only the flour as it was", second, err)
			}
			requireAmount(t, second.Items[0], tc.want, ptr(UnitGram))
			if n := d.count(t, `SELECT count(*) FROM items WHERE list_id = $1`, listID); n != 1 {
				t.Errorf("%d items on the list, want only the flour", n)
			}
			if events, activities := d.pub.take(); len(events) != 0 || len(activities) != 0 || d.entries(t, groupID) != entries || d.uses(t, groupID, "Mehl") != uses {
				t.Error("the repeat published, recorded or counted something")
			}
		})
	}
}

// TestAddBatch_repeatedWhileWaiting lets the same batch arrive a second time
// while the first request still waits for the flour. The second one reads the
// flour before the first is done, which is the hard case: it must look for
// the batch after it got the lock, and read the items again.
func TestAddBatch_repeatedWhileWaiting(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 2*batchTimeout)
	defer cancel()
	anna := newTestUser(t, d.pool, "anna")

	for _, tc := range []struct {
		name    string
		checked bool
		// wantItems is what both answers name.
		wantItems int
	}{
		{"the flour is raised", false, 1},
		{"the flour is checked, so the fallback is created", true, 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			groupID, listID := d.household(t, anna)
			flour := d.create(t, anna, listID, "Mehl")
			if tc.checked {
				if _, err := d.svc.Update(ctx, anna, flour.ID, Change{Checked: Some(true)}, mustHLC(t, time.Now(), 0, "anna")); err != nil {
					t.Fatal(err)
				}
			}
			d.pub.take()
			start := time.Now()
			batch, clock := Batch{Updates: []BatchUpdate{raiseTo(t, flour, 700)}}, mustHLC(t, start.Add(3*time.Hour), 0, "anna")

			tx, err := d.pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = tx.Rollback(ctx) }()
			if _, err := tx.Exec(ctx, `SELECT 1 FROM items WHERE id = $1 FOR UPDATE`, flour.ID); err != nil {
				t.Fatal(err)
			}
			var results [2]BatchResult
			var errs [2]error
			var wg sync.WaitGroup
			for i := range 2 {
				// The server time of the second request is later, so its
				// replaced clock would win.
				svc := d.at(start.Add(time.Duration(i) * time.Minute))
				wg.Go(func() { results[i], errs[i] = svc.AddBatch(ctx, anna, listID, batch, clock) })
				d.waitForLocks(t, i+1)
			}
			if err := tx.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			wg.Wait()

			for i := range 2 {
				if errs[i] != nil || len(results[i].Items) != tc.wantItems {
					t.Fatalf("answer %d = %+v, %v, want %d items", i, results[i], errs[i], tc.wantItems)
				}
			}
			for i, it := range results[0].Items {
				if other := results[1].Items[i]; it.ID != other.ID || it.ServerSeq != other.ServerSeq {
					t.Errorf("item %d differs: %+v and %+v", i, it, other)
				}
			}
			if events, activities := d.pub.take(); len(events) != 1 || len(activities) != 1 || d.entries(t, groupID) != 1 {
				t.Errorf("%d events, %d activities, %d entries; want one each", len(events), len(activities), d.entries(t, groupID))
			}
		})
	}
}

// waitForLock waits until some connection of the database is blocked by a
// lock, so a test knows that the other transaction has reached it.
func (d batchDB) waitForLock(t *testing.T) {
	t.Helper()
	d.waitForLocks(t, 1)
}

// waitForLocks waits until n connections are blocked.
func (d batchDB) waitForLocks(t *testing.T, n int) {
	t.Helper()
	deadline := time.Now().Add(batchTimeout)
	for d.count(t, `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`) < n {
		if time.Now().After(deadline) {
			t.Fatalf("fewer than %d transactions are waiting for a lock", n)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// TestAddBatch_concurrent repeats every race a few times, because a missing
// lock or a wrong lock order only shows sometimes. PostgreSQL ends a deadlock
// after one second with an error, which fails the test.
func TestAddBatch_concurrent(t *testing.T) {
	const rounds = 15
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	anna, ben := newTestUser(t, d.pool, "anna"), newTestUser(t, d.pool, "ben")

	t.Run("the same batch twice at once is stored once", func(t *testing.T) {
		groupID, listID := d.household(t, anna, ben)
		recipeID := d.recipe(t, anna, "households", "Lasagne")
		for name, make := range map[string]func(flour, gone Item) Batch{
			"creates": func(_, _ Item) Batch {
				return Batch{Creates: []NewItem{newBatchItem(t, "Eier"), newBatchItem(t, "Salz")}}
			},
			"updates":   func(flour, _ Item) Batch { return Batch{Updates: []BatchUpdate{raiseTo(t, flour, 700)}} },
			"fallbacks": func(_, gone Item) Batch { return Batch{Updates: []BatchUpdate{raiseTo(t, gone, 700)}} },
			// Nothing to lock: only the IDs of the new items stop the second.
			"unknown items": func(_, _ Item) Batch {
				return Batch{Updates: []BatchUpdate{raiseTo(t, Item{ID: newItemID(t), Name: "Hefe"}, 700)}}
			},
			"mixed": func(flour, gone Item) Batch {
				return Batch{Creates: []NewItem{newBatchItem(t, "Eier")}, Updates: []BatchUpdate{raiseTo(t, gone, 700), raiseTo(t, flour, 700)}}
			},
		} {
			for round := range rounds {
				flour, gone := d.create(t, anna, listID, "Mehl"), d.create(t, anna, listID, "Zucker")
				if _, err := d.svc.Delete(ctx, anna, gone.ID); err != nil {
					t.Fatal(err)
				}
				d.pub.take()
				entries := d.entries(t, groupID)
				batch, clock := make(flour, gone), mustHLC(t, time.Now(), 0, "anna")
				if round%2 == 1 {
					// The server replaces this clock, by another time for each
					// of the two requests.
					clock = mustHLC(t, time.Now().Add(3*time.Hour), 0, "anna")
				}
				batch.RecipeID = recipeID

				var results [2]BatchResult
				var errs [2]error
				together(
					func() { results[0], errs[0] = d.svc.AddBatch(ctx, anna, listID, batch, clock) },
					func() { results[1], errs[1] = d.svc.AddBatch(ctx, anna, listID, batch, clock) },
				)
				if errs[0] != nil || errs[1] != nil {
					t.Fatalf("%s: AddBatch() errors = %v, %v", name, errs[0], errs[1])
				}
				if len(results[0].Items) != len(results[1].Items) || len(results[0].Items) == 0 {
					t.Fatalf("%s: answers differ: %+v and %+v", name, results[0], results[1])
				}
				for i, it := range results[0].Items {
					if other := results[1].Items[i]; it.ID != other.ID || it.ServerSeq != other.ServerSeq {
						t.Fatalf("%s: item %d differs: %+v and %+v", name, i, it, other)
					}
				}
				if events, activities := d.pub.take(); len(events) != 1 || len(activities) != 1 || d.entries(t, groupID) != entries+1 {
					t.Fatalf("%s: %d events, %d activities, want one each", name, len(events), len(activities))
				}
			}
		}
	})

	t.Run("two batches with the same items in reverse order both succeed", func(t *testing.T) {
		_, listID := d.household(t, anna, ben)
		for range rounds {
			var forward, backward Batch
			for range 6 {
				it := d.create(t, anna, listID, "Reis")
				forward.Updates = append(forward.Updates, raiseTo(t, it, 700))
				backward.Updates = append([]BatchUpdate{raiseTo(t, it, 800)}, backward.Updates...)
			}
			first, second := mustHLC(t, time.Now(), 0, "anna"), mustHLC(t, time.Now().Add(time.Second), 0, "ben")

			var errA, errB error
			together(
				func() { _, errA = d.svc.AddBatch(ctx, anna, listID, forward, first) },
				func() { _, errB = d.svc.AddBatch(ctx, ben, listID, backward, second) },
			)
			if errA != nil || errB != nil {
				t.Fatalf("AddBatch() errors = %v, %v", errA, errB)
			}
			// The later clock wins in both orders.
			for _, u := range forward.Updates {
				stored, err := d.repo.Get(ctx, u.ItemID)
				if err != nil {
					t.Fatal(err)
				}
				requireAmount(t, stored, 800, ptr(UnitGram))
			}
		}
	})

	// Without a shared item: that would make the second batch wait before it
	// ever reaches the history.
	t.Run("two batches with the same names in reverse order both succeed", func(t *testing.T) {
		groupID, listID := d.household(t, anna, ben)
		names := strings.Fields("Mehl Eier Zucker Butter Salz Milch Hefe Reis Linsen Tomaten Zwiebeln Karotten")
		for range rounds {
			var forward, backward Batch
			for i := range names {
				forward.Creates = append(forward.Creates, newBatchItem(t, names[i]))
				backward.Creates = append(backward.Creates, newBatchItem(t, names[len(names)-1-i]))
			}
			first, second := mustHLC(t, time.Now(), 0, "anna"), mustHLC(t, time.Now(), 0, "ben")

			var errA, errB error
			together(
				func() { _, errA = d.svc.AddBatch(ctx, anna, listID, forward, first) },
				func() { _, errB = d.svc.AddBatch(ctx, ben, listID, backward, second) },
			)
			if errA != nil || errB != nil {
				t.Fatalf("AddBatch() errors = %v, %v", errA, errB)
			}
		}
		if n := d.uses(t, groupID, "Mehl"); n != 2*rounds {
			t.Errorf("use_count of Mehl = %d, want %d", n, 2*rounds)
		}
	})

	t.Run("the recipe is deleted at the same time", func(t *testing.T) {
		_, listID := d.household(t, anna, ben)
		for range rounds {
			recipeID := d.recipe(t, anna, "households", "Lasagne")
			// Items from the same recipe: deleting it changes them, too.
			var updates []BatchUpdate
			for range 5 {
				it := d.create(t, anna, listID, "Mehl")
				d.exec(t, `UPDATE items SET recipe_id = $1 WHERE id = $2`, recipeID, it.ID)
				updates = append([]BatchUpdate{raiseTo(t, it, 700)}, updates...)
			}
			batch, clock := Batch{RecipeID: recipeID, Creates: []NewItem{newBatchItem(t, "Eier")}, Updates: updates}, mustHLC(t, time.Now(), 0, "anna")

			var got BatchResult
			var errBatch, errDelete error
			together(
				func() { got, errBatch = d.svc.AddBatch(ctx, anna, listID, batch, clock) },
				func() { _, errDelete = d.pool.Exec(ctx, `DELETE FROM recipes WHERE id = $1`, recipeID) },
			)
			if errBatch != nil || errDelete != nil {
				t.Fatalf("AddBatch() error = %v, delete error = %v", errBatch, errDelete)
			}
			// Whoever was first: the items are there, the reference is not.
			for _, it := range got.Items {
				if stored, err := d.repo.Get(ctx, it.ID); err != nil || stored.RecipeID != nil {
					t.Fatalf("stored item = %+v, %v, want it without a recipe", stored, err)
				}
			}
		}
	})

	t.Run("the list is deleted at the same time", func(t *testing.T) {
		groupID, _ := d.household(t, anna, ben)
		for range rounds {
			l, err := d.lists.Create(ctx, anna, groupID, "Baumarkt", "")
			if err != nil {
				t.Fatal(err)
			}
			batch := Batch{Updates: []BatchUpdate{raiseTo(t, d.create(t, anna, l.ID, "Mehl"), 700), raiseTo(t, d.create(t, anna, l.ID, "Eier"), 700)},
				Creates: []NewItem{newBatchItem(t, "Salz")}}
			clock := mustHLC(t, time.Now(), 0, "anna")

			var errBatch, errDelete error
			together(
				func() { _, errBatch = d.svc.AddBatch(ctx, anna, l.ID, batch, clock) },
				func() { errDelete = d.lists.Delete(ctx, anna, l.ID) },
			)
			if errDelete != nil || (errBatch != nil && !errors.Is(errBatch, ErrListNotFound)) {
				t.Fatalf("AddBatch() error = %v, delete error = %v", errBatch, errDelete)
			}
			if n := d.count(t, `SELECT count(*) FROM activity_entries WHERE list_id = $1 AND kind = 'recipeAdded'`, l.ID); n != 0 {
				t.Fatalf("%d entries of the deleted list are left", n)
			}
		}
	})

	// Many items, so that the deletion really falls into the batch and not
	// before or after it.
	t.Run("the household is deleted at the same time", func(t *testing.T) {
		groups := group.NewService(d.groups, nil)
		for range rounds {
			groupID, listID := d.household(t, anna, ben)
			batch := Batch{RecipeID: d.recipe(t, anna, "households", "Lasagne")}
			for range 20 {
				batch.Updates = append(batch.Updates, raiseTo(t, d.create(t, anna, listID, "Mehl"), 700))
				batch.Creates = append(batch.Creates, newBatchItem(t, "Eier"))
			}
			clock := mustHLC(t, time.Now(), 0, "anna")

			var errBatch, errDelete error
			together(
				func() { _, errBatch = d.svc.AddBatch(ctx, ben, listID, batch, clock) },
				func() {
					time.Sleep(3 * time.Millisecond)
					errDelete = groups.Delete(ctx, anna, groupID)
				},
			)
			if errDelete != nil || (errBatch != nil && !errors.Is(errBatch, ErrListNotFound)) {
				t.Fatalf("AddBatch() error = %v, delete error = %v", errBatch, errDelete)
			}
			if n := d.count(t, `SELECT count(*) FROM items WHERE list_id = $1`, listID); n != 0 {
				t.Fatalf("%d items of the deleted household are left", n)
			}
		}
	})
}

// TestAddBatch_recipeName checks who learns the title of a recipe: it is in
// the activity only if every member of the household may read the recipe, and
// never anywhere else.
func TestAddBatch_recipeName(t *testing.T) {
	d := newBatchDB(t)
	ctx := context.Background()
	anna, ben, clara := newTestUser(t, d.pool, "anna"), newTestUser(t, d.pool, "ben"), newTestUser(t, d.pool, "clara")
	_, shared := d.household(t, anna, ben)
	_, alone := d.household(t, anna)
	// Anna and Clara share a household Ben is not in.
	d.household(t, clara, anna)
	const title = "Überraschungstorte"

	deleted := d.recipe(t, anna, "households", title)
	d.exec(t, `DELETE FROM recipes WHERE id = $1`, deleted)
	hidden := d.recipe(t, anna, "public", title)
	d.exec(t, `UPDATE recipes SET hidden_at = now() WHERE id = $1`, hidden)

	for _, tc := range []struct {
		name             string
		list, recipe     uuid.UUID
		wantID, wantName bool
	}{
		{"own private recipe on a shared list", shared, d.recipe(t, anna, "private", title), true, false},
		{"own private recipe, nobody else in the household", alone, d.recipe(t, anna, "private", title), true, true},
		{"own recipe for households", shared, d.recipe(t, anna, "households", title), true, true},
		{"recipe of a housemate", shared, d.recipe(t, ben, "households", title), true, true},
		{"recipe from another household", shared, d.recipe(t, clara, "households", title), true, false},
		{"public recipe", shared, d.recipe(t, clara, "public", title), true, true},
		{"own recipe that is hidden", shared, hidden, true, false},
		{"private recipe of a housemate", shared, d.recipe(t, ben, "private", title), false, false},
		{"deleted recipe", shared, deleted, false, false},
		{"unknown recipe", shared, uuid.New(), false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d.pub.take()
			got, err := d.svc.AddBatch(ctx, anna, tc.list, Batch{RecipeID: tc.recipe, Creates: []NewItem{newBatchItem(t, "Eier")}}, mustHLC(t, time.Now(), 0, "anna"))
			if err != nil || len(got.Items) != 1 {
				t.Fatalf("AddBatch() = %+v, %v, want one item", got, err)
			}
			var wantID *uuid.UUID
			if tc.wantID {
				wantID = &tc.recipe
			}
			if !equalPtr(got.Items[0].RecipeID, wantID) {
				t.Errorf("RecipeID = %v, want %v", got.Items[0].RecipeID, wantID)
			}

			events, activities := d.pub.take()
			if len(events) != 1 || len(activities) != 1 {
				t.Fatalf("%d events, %d activities, want 1 and 1", len(events), len(activities))
			}
			detail := activities[0].Detail
			if !equalPtr(detail.RecipeID, wantID) || (detail.RecipeName != nil) != tc.wantName {
				t.Errorf("detail = %+v, want ID %t and name %t", detail, tc.wantID, tc.wantName)
			}
			if tc.wantName && *detail.RecipeName != title {
				t.Errorf("name = %q, want %q", *detail.RecipeName, title)
			}
			// The raw data, so a title in an unexpected field is found, too.
			var stored string
			if err := d.pool.QueryRow(ctx, `SELECT to_jsonb(a)::text FROM activity_entries a WHERE id = $1`, activities[0].ID).Scan(&stored); err != nil {
				t.Fatal(err)
			}
			if strings.Contains(stored, title) != tc.wantName {
				t.Errorf("stored entry %s, want the title in it: %t", stored, tc.wantName)
			}
			event, err := json.Marshal(events)
			if err != nil || strings.Contains(string(event), title) {
				t.Errorf("event with the items %s, %v, want no title", event, err)
			}
		})
	}

	// The rule follows the household of the list, not the one of the recipe.
	t.Run("a new member who may not read the recipe hides the name", func(t *testing.T) {
		recipeID := d.recipe(t, ben, "households", title)
		dora := newTestUser(t, d.pool, "dora")
		send := func() *string {
			t.Helper()
			d.pub.take()
			if _, err := d.svc.AddBatch(ctx, anna, alone, Batch{RecipeID: recipeID, Creates: []NewItem{newBatchItem(t, "Eier")}}, mustHLC(t, time.Now(), 0, "anna")); err != nil {
				t.Fatal(err)
			}
			_, activities := d.pub.take()
			return activities[0].Detail.RecipeName
		}
		if send() == nil {
			t.Error("no name, although Anna is alone in the household and may read the recipe")
		}
		l, err := d.lists.Get(ctx, anna, alone)
		if err != nil {
			t.Fatal(err)
		}
		if err := d.groups.AddMember(ctx, l.GroupID, dora, group.RoleMember); err != nil {
			t.Fatal(err)
		}
		if name := send(); name != nil {
			t.Errorf("name = %q, but Dora may not read the recipe", *name)
		}
	})
}

// TestAddBatch_history checks that a batch counts uses but never changes the
// amount the household usually buys (E8 of ADR 0016).
func TestAddBatch_history(t *testing.T) {
	d := newBatchDB(t)
	ctx := context.Background()
	anna := newTestUser(t, d.pool, "anna")
	groupID, listID := d.household(t, anna)
	flour := d.create(t, anna, listID, "Mehl") // remembers 500 g
	d.create(t, anna, listID, "Butter")

	type entry struct {
		name     string
		quantity *float64
		unit     *string
		uses     int
	}
	history := func(t *testing.T, name string) entry {
		t.Helper()
		var e entry
		if err := d.pool.QueryRow(ctx, `SELECT display_name, last_quantity::float8, last_unit, use_count FROM item_history
			WHERE group_id = $1 AND normalized_name = item_history_key($2)`, groupID, name).Scan(&e.name, &e.quantity, &e.unit, &e.uses); err != nil {
			t.Fatalf("history of %s: %v", name, err)
		}
		return e
	}

	batch := Batch{
		Creates: []NewItem{newBatchItem(t, "butter"), newBatchItem(t, "Eier"), newBatchItem(t, "  EIER"), newBatchItem(t, "Salz")},
		Updates: []BatchUpdate{raiseTo(t, flour, 700)},
	}
	if _, err := d.svc.AddBatch(ctx, anna, listID, batch, mustHLC(t, time.Now(), 0, "anna")); err != nil {
		t.Fatalf("AddBatch() error = %v", err)
	}

	for _, tc := range []struct {
		name string
		want entry
	}{
		{"raised", entry{"Mehl", ptr(500.0), ptr("g"), 2}},
		{"created again", entry{"butter", ptr(500.0), ptr("g"), 2}},
		{"new", entry{"Salz", nil, nil, 1}},
		{"new, twice in the batch", entry{"EIER", nil, nil, 2}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := history(t, tc.want.name)
			if got.name != tc.want.name || !equalPtr(got.quantity, tc.want.quantity) || !equalPtr(got.unit, tc.want.unit) || got.uses != tc.want.uses {
				t.Errorf("history = %+v, want %+v", got, tc.want)
			}
		})
	}
}
