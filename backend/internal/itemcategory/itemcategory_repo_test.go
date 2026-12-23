// Integration tests against a real PostgreSQL: which assignment wins, what
// else happens to the entries of the item history, and migration 00016.
package itemcategory_test

import (
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"regexp"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"gopkg.in/yaml.v3"

	"tuolino/db/migrations"
	"tuolino/internal/group"
	"tuolino/internal/item"
	"tuolino/internal/itemcategory"
	"tuolino/internal/list"
	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/platform/db/sqlcgen"
	"tuolino/internal/suggestion"
)

const (
	checkViolation = "23514" // SQLSTATE
	// waitTimeout ends a test whose transactions wait for each other forever.
	waitTimeout = 30 * time.Second
)

func ptr[T any](v T) *T { return &v }

// testDB is a real database with the services around categories.
type testDB struct {
	pool        *pgxpool.Pool
	groups      *group.Service
	lists       *list.Service
	items       *item.Service
	suggestions *suggestion.Service
	categories  *itemcategory.Service
	anna        uuid.UUID
}

func newTestDB(t *testing.T) testDB {
	t.Helper()
	pool := dbtest.NewPool(t)
	groupRepo := group.NewPostgresRepository(pool)
	queries := sqlcgen.New(pool)
	d := testDB{
		pool:        pool,
		groups:      group.NewService(groupRepo, nil),
		lists:       list.NewService(list.NewPostgresRepository(pool), groupRepo, nil),
		suggestions: suggestion.NewService(suggestion.NewPostgresRepository(queries), groupRepo),
		categories:  itemcategory.NewService(itemcategory.NewPostgresRepository(pool), groupRepo, nil),
	}
	d.items = item.NewService(item.NewPostgresRepository(pool), d.lists, nil)
	u, err := queries.UpsertUserByGoogleSub(context.Background(), sqlcgen.UpsertUserByGoogleSubParams{
		GoogleSub: "itemcategory-test-anna", Email: "anna@example.com", DisplayName: "Anna", NameGiven: true,
	})
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	d.anna = u.ID
	return d
}

// household creates a new group, so the subtests share a database but no
// entries.
func (d testDB) household(t *testing.T) uuid.UUID {
	t.Helper()
	// Straight into the tables: the service limits how many groups a user has.
	var id uuid.UUID
	err := d.pool.QueryRow(context.Background(), `
		WITH g AS (INSERT INTO groups (name, created_by) VALUES ('WG', $1) RETURNING id)
		INSERT INTO group_members (group_id, user_id, role) SELECT id, $1, 'owner' FROM g RETURNING group_id`,
		d.anna).Scan(&id)
	if err != nil {
		t.Fatalf("create group: %v", err)
	}
	return id
}

func (d testDB) list(t *testing.T, groupID uuid.UUID) uuid.UUID {
	t.Helper()
	l, err := d.lists.Create(context.Background(), d.anna, groupID, "Einkauf", list.IconGeneral)
	if err != nil {
		t.Fatalf("create list: %v", err)
	}
	return l.ID
}

func (d testDB) set(t *testing.T, groupID uuid.UUID, name string, c *itemcategory.Category, clock item.HLC) suggestion.Suggestion {
	t.Helper()
	s, err := d.categories.Set(context.Background(), d.anna, groupID, itemcategory.Assignment{Name: name, Category: c, Clock: clock})
	if err != nil {
		t.Fatalf("Set(%q) error = %v", name, err)
	}
	return s
}

// entries returns the suggestions of the group by name.
func (d testDB) entries(t *testing.T, groupID uuid.UUID) map[string]suggestion.Suggestion {
	t.Helper()
	found, err := d.suggestions.ListForGroup(context.Background(), d.anna, groupID)
	if err != nil {
		t.Fatalf("ListForGroup: %v", err)
	}
	out := make(map[string]suggestion.Suggestion, len(found))
	for _, s := range found {
		out[s.Name] = s
	}
	return out
}

// clockAt returns a clock some minutes after a fixed time in the past, so the
// server never limits it.
func clockAt(t *testing.T, minutes int, node string) item.HLC {
	t.Helper()
	clock, err := item.NewHLC(time.Date(2026, 12, 1, 10, minutes, 0, 0, time.UTC), 0, node)
	if err != nil {
		t.Fatalf("NewHLC: %v", err)
	}
	return clock
}

func requireAssignment(t *testing.T, s suggestion.Suggestion, category *itemcategory.Category, clock item.HLC) {
	t.Helper()
	if (s.Category == nil) != (category == nil) || (category != nil && *s.Category != string(*category)) {
		t.Errorf("category of %q = %s, want %s", s.Name, text(s.Category), text((*string)(category)))
	}
	if s.CategoryClock == nil || *s.CategoryClock != string(clock) {
		t.Errorf("clock of %q = %s, want %s", s.Name, text(s.CategoryClock), clock)
	}
}

func text(s *string) string {
	if s == nil {
		return "none"
	}
	return *s
}

func TestSet_database(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()

	t.Run("the later clock wins", func(t *testing.T) {
		first, second := clockAt(t, 10, "anna"), clockAt(t, 20, "ben")
		tests := []struct {
			name         string
			clock        item.HLC
			category     *itemcategory.Category
			wantCategory *itemcategory.Category
			wantClock    item.HLC
		}{
			{"newer", second, ptr(itemcategory.Pantry), ptr(itemcategory.Pantry), second},
			{"same clock", first, ptr(itemcategory.Pantry), ptr(itemcategory.Chilled), first},
			{"older", clockAt(t, 5, "ben"), ptr(itemcategory.Pantry), ptr(itemcategory.Chilled), first},
			{"newer, back to automatic", second, nil, nil, second},
			{"older, back to automatic", clockAt(t, 5, "ben"), nil, ptr(itemcategory.Chilled), first},
			{"newer, other", second, ptr(itemcategory.Other), ptr(itemcategory.Other), second},
		}
		for _, tt := range tests {
			t.Run(tt.name, func(t *testing.T) {
				groupID := d.household(t)
				requireAssignment(t, d.set(t, groupID, "Eier", ptr(itemcategory.Chilled), first), ptr(itemcategory.Chilled), first)

				requireAssignment(t, d.set(t, groupID, "Eier", tt.category, tt.clock), tt.wantCategory, tt.wantClock)
				// Loading shows the same as the answer.
				requireAssignment(t, d.entries(t, groupID)["Eier"], tt.wantCategory, tt.wantClock)
			})
		}
	})

	t.Run("back to automatic keeps the clock against a late assignment", func(t *testing.T) {
		groupID := d.household(t)
		d.set(t, groupID, "Eier", nil, clockAt(t, 20, "anna"))

		got := d.set(t, groupID, "Eier", ptr(itemcategory.Pantry), clockAt(t, 10, "ben"))

		requireAssignment(t, got, nil, clockAt(t, 20, "anna"))
	})

	t.Run("a device that runs ahead does not block the others", func(t *testing.T) {
		groupID := d.household(t)
		ahead, err := item.NewHLC(time.Now().Add(24*time.Hour), 0, "ahead")
		if err != nil {
			t.Fatal(err)
		}
		if got := d.set(t, groupID, "Eier", ptr(itemcategory.Pantry), ahead); *got.CategoryClock >= string(ahead) {
			t.Fatalf("stored clock %s, want the server time", *got.CategoryClock)
		}
		later, err := item.NewHLC(time.Now().Add(time.Second), 0, "ben")
		if err != nil {
			t.Fatal(err)
		}

		requireAssignment(t, d.set(t, groupID, "Eier", ptr(itemcategory.Chilled), later), ptr(itemcategory.Chilled), later)
	})

	t.Run("other spellings are the same name, and assigning is not a use", func(t *testing.T) {
		groupID := d.household(t)
		usedAt := time.Date(2026, 6, 1, 10, 0, 0, 0, time.UTC)
		if err := suggestion.RecordIn(ctx, sqlcgen.New(d.pool), suggestion.Record{
			GroupID: groupID, Name: "Bio Äpfel", Quantity: ptr(2.0), Unit: ptr("kg"), UsedAt: usedAt,
		}); err != nil {
			t.Fatal(err)
		}

		// Other case, extra whitespace and a decomposed umlaut.
		got := d.set(t, groupID, " BIO  A\u0308pfel", ptr(itemcategory.Produce), clockAt(t, 1, "anna"))

		requireAssignment(t, got, ptr(itemcategory.Produce), clockAt(t, 1, "anna"))
		if got.Name != "Bio Äpfel" || got.UseCount != 1 || !got.LastUsedAt.Equal(usedAt) || got.Quantity == nil || *got.Quantity != 2 {
			t.Errorf("entry = %+v, want everything but the category unchanged", got)
		}
		if n := len(d.entries(t, groupID)); n != 1 {
			t.Errorf("%d entries, want 1", n)
		}
	})

	t.Run("a name without an entry gets one, only in this household", func(t *testing.T) {
		groupID, other := d.household(t), d.household(t)
		before := time.Now().Add(-time.Minute)

		got := d.set(t, groupID, "Eier", ptr(itemcategory.Chilled), clockAt(t, 1, "anna"))

		if got.ID == uuid.Nil || got.Name != "Eier" || got.UseCount != 1 || got.Quantity != nil || got.LastUsedAt.Before(before) {
			t.Errorf("new entry = %+v", got)
		}
		if n := len(d.entries(t, other)); n != 0 {
			t.Errorf("the other household has %d entries, want 0", n)
		}
	})

	t.Run("forgetting removes category and clock", func(t *testing.T) {
		groupID := d.household(t)
		s := d.set(t, groupID, "Eier", ptr(itemcategory.Chilled), clockAt(t, 20, "anna"))
		if err := d.suggestions.Delete(ctx, d.anna, groupID, s.ID); err != nil {
			t.Fatal(err)
		}

		// Even an older clock counts now: nothing is left to compare with.
		requireAssignment(t, d.set(t, groupID, "Eier", ptr(itemcategory.Pantry), clockAt(t, 10, "ben")), ptr(itemcategory.Pantry), clockAt(t, 10, "ben"))
	})

	t.Run("an outsider changes nothing", func(t *testing.T) {
		groupID := d.household(t)
		_, err := d.categories.Set(ctx, uuid.New(), groupID, itemcategory.Assignment{Name: "Eier", Clock: clockAt(t, 1, "eve")})
		if !errors.Is(err, itemcategory.ErrGroupNotFound) {
			t.Errorf("Set() error = %v, want ErrGroupNotFound", err)
		}
		if n := len(d.entries(t, groupID)); n != 0 {
			t.Errorf("%d entries, want 0", n)
		}
	})

	t.Run("a deleted group is not found", func(t *testing.T) {
		// The service checks the membership first; this is the race after it.
		_, _, err := itemcategory.NewPostgresRepository(d.pool).Set(ctx, uuid.New(),
			itemcategory.Assignment{Name: "Eier", Clock: clockAt(t, 1, "anna")}, time.Now())
		if !errors.Is(err, itemcategory.ErrGroupNotFound) {
			t.Errorf("Set() error = %v, want ErrGroupNotFound", err)
		}
	})
}

// The limit for a clock that runs ahead, and what happens if the limited
// clock is not greater than the stored one (#564).
func TestSet_clockAhead(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	repo := itemcategory.NewPostgresRepository(d.pool)
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	at := func(offset time.Duration, counter uint16, node string) item.HLC {
		t.Helper()
		clock, err := item.NewHLC(now.Add(offset), counter, node)
		if err != nil {
			t.Fatalf("NewHLC: %v", err)
		}
		return clock
	}
	const limit, over = item.MaxClockSkew, item.MaxClockSkew + time.Millisecond

	tests := []struct {
		name string
		// before is stored first, "" for no entry. It is within the limit.
		before, sent item.HLC
		// want is the clock stored afterwards; wins says whose category.
		want item.HLC
		wins bool
	}{
		{"a new entry, at the limit", "", at(limit, 7, "anna"), at(limit, 7, "anna"), true},
		{"a new entry, above the limit", "", at(over, 7, "anna"), at(0, 7, "anna"), true},
		{"above an older one", at(-time.Hour, 0, "ben"), at(over, 7, "anna"), at(0, 7, "anna"), true},
		{"above one that is newer than the server", at(3*time.Minute, 2, "ben"), at(over, 7, "anna"), at(3*time.Minute, 3, "anna"), true},
		{"above its own earlier one of the same moment", at(0, 7, "anna"), at(time.Hour, 7, "anna"), at(0, 8, "anna"), true},
		{"a full counter", at(limit, math.MaxUint16, "ben"), at(over, 0, "anna"), at(over, 0, "anna"), true},
		{"within the limit it can still lose", at(3*time.Minute, 0, "ben"), at(2*time.Minute, 0, "anna"), at(3*time.Minute, 0, "ben"), false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			groupID := d.household(t)
			if tt.before != "" {
				if _, changed, err := repo.Set(ctx, groupID, itemcategory.Assignment{Name: "Eier", Category: ptr(itemcategory.Chilled), Clock: tt.before}, now); err != nil || !changed {
					t.Fatalf("first Set() = %t, %v", changed, err)
				}
			}

			got, changed, err := repo.Set(ctx, groupID, itemcategory.Assignment{Name: "Eier", Category: ptr(itemcategory.Pantry), Clock: tt.sent}, now)

			if err != nil || changed != tt.wins {
				t.Fatalf("Set() changed = %t, %v; want %t", changed, err, tt.wins)
			}
			want := itemcategory.Chilled
			if tt.wins {
				want = itemcategory.Pantry
			}
			requireAssignment(t, got, &want, tt.want)
			requireAssignment(t, d.entries(t, groupID)["Eier"], &want, tt.want)
		})
	}

	// The second attempt must see the stored clock of the first one: if two
	// requests raised the same clock, one device would miss a change.
	t.Run("many at once never store the same clock twice", func(t *testing.T) {
		groupID := d.household(t)
		const requests = 12
		clocks := make([]string, requests)
		var wg sync.WaitGroup
		for i := range requests {
			// Stamped here: at may end the test, which only its goroutine may do.
			clock := at(time.Hour, uint16(i), "anna")
			wg.Go(func() {
				got, changed, err := repo.Set(ctx, groupID, itemcategory.Assignment{Name: "Eier", Category: ptr(itemcategory.Pantry), Clock: clock}, now)
				if err != nil || !changed {
					t.Errorf("Set() changed = %t, %v; want every one to win", changed, err)
					return
				}
				clocks[i] = *got.CategoryClock
			})
		}
		wg.Wait()
		slices.Sort(clocks)
		if n := len(slices.Compact(slices.Clone(clocks))); n != requests {
			t.Errorf("%d different clocks for %d requests: %v", n, requests, clocks)
		}
		if last := *d.entries(t, groupID)["Eier"].CategoryClock; last != clocks[requests-1] {
			t.Errorf("stored %s, want the greatest, %s", last, clocks[requests-1])
		}
	})
}

// SQL compares the clocks here, Go does it for items. Both must agree on
// every pair, also where a language collation would order the nodes otherwise.
func TestSet_comparesClocksLikeGo(t *testing.T) {
	d := newTestDB(t)
	repo := itemcategory.NewPostgresRepository(d.pool)
	var clocks []item.HLC
	for _, node := range []string{"B", "a", "A-b", "Ab", "a-b", "ab", "a_b", "9", "_", "-"} {
		clocks = append(clocks, clockAt(t, 1, node))
	}
	clocks = append(clocks, clockAt(t, 2, "a"))

	// Without COLLATE "C" the test would only mean something if the database
	// sorted otherwise by default: make sure it does.
	var languageOrder bool
	if err := d.pool.QueryRow(context.Background(), `SELECT 'a' < 'B'`).Scan(&languageOrder); err != nil {
		t.Fatal(err)
	}
	if !languageOrder {
		t.Fatal("the test database sorts byte by byte, so this test proves nothing")
	}

	groupID := d.household(t)
	for i, stored := range clocks {
		for j, incoming := range clocks {
			name := fmt.Sprintf("item %d %d", i, j)
			d.set(t, groupID, name, ptr(itemcategory.Chilled), stored)
			_, changed, err := repo.Set(context.Background(), groupID,
				itemcategory.Assignment{Name: name, Category: ptr(itemcategory.Pantry), Clock: incoming}, time.Now())
			if err != nil {
				t.Fatal(err)
			}
			if want := incoming > stored; changed != want {
				t.Errorf("%s after %s: changed = %t, want %t as in Go", incoming, stored, changed, want)
			}
		}
	}
}

func TestListForGroup_keepsOldAssignments(t *testing.T) {
	d := newTestDB(t)
	groupID := d.household(t)
	d.set(t, groupID, "Alt zugeordnet", ptr(itemcategory.Other), clockAt(t, 1, "anna"))
	d.set(t, groupID, "Alt automatisch", nil, clockAt(t, 1, "anna"))
	ctx := context.Background()
	if _, err := d.pool.Exec(ctx, `UPDATE item_history SET last_used_at = '2025-01-01' WHERE group_id = $1`, groupID); err != nil {
		t.Fatal(err)
	}
	if _, err := d.pool.Exec(ctx, `
		INSERT INTO item_history (group_id, normalized_name, display_name, last_used_at)
		SELECT $1, 'neu ' || n, 'neu ' || n, '2026-01-01'::timestamptz + n * interval '1 minute'
		FROM generate_series(1, $2::int) AS n`, groupID, suggestion.MaxSuggestions); err != nil {
		t.Fatal(err)
	}
	// One of the latest entries is assigned, too: it must not come twice.
	newest := fmt.Sprintf("neu %d", suggestion.MaxSuggestions)
	d.set(t, groupID, newest, ptr(itemcategory.Frozen), clockAt(t, 1, "anna"))

	got, err := d.suggestions.ListForGroup(ctx, d.anna, groupID)
	if err != nil {
		t.Fatal(err)
	}

	if len(got) != suggestion.MaxSuggestions+1 {
		t.Fatalf("%d suggestions, want the %d latest and the old assigned one", len(got), suggestion.MaxSuggestions)
	}
	if got[0].Name != newest {
		t.Errorf("first = %q, want the latest, %q", got[0].Name, newest)
	}
	last := got[len(got)-1]
	if last.Name != "Alt zugeordnet" {
		t.Errorf("last = %q, want the old assigned one", last.Name)
	}
	requireAssignment(t, last, ptr(itemcategory.Other), clockAt(t, 1, "anna"))
}

func TestItemChangesKeepTheCategory(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	groupID := d.household(t)
	listID := d.list(t, groupID)
	assigned := clockAt(t, 1, "anna")
	d.set(t, groupID, "Eier", ptr(itemcategory.Chilled), assigned)
	clock, err := item.NewClock("test", time.Now)
	if err != nil {
		t.Fatal(err)
	}
	newItem := func(name string) item.NewItem {
		return item.NewItem{ID: uuid.New(), Name: name, Quantity: ptr(6.0), Unit: ptr(item.UnitPiece)}
	}

	created, err := d.items.Create(ctx, d.anna, listID, newItem("eier"), clock.Next())
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	requireAssignment(t, d.entries(t, groupID)["eier"], ptr(itemcategory.Chilled), assigned)

	// Away from the name and back to it, together with a new quantity.
	for _, name := range []string{"Bio-Eier", "EIER"} {
		if _, err := d.items.Update(ctx, d.anna, created.ID,
			item.Change{Name: item.Some(name), Quantity: item.Some(ptr(10.0))}, clock.Next()); err != nil {
			t.Fatalf("Update: %v", err)
		}
	}
	entries := d.entries(t, groupID)
	requireAssignment(t, entries["EIER"], ptr(itemcategory.Chilled), assigned)
	// The assignment stays with the old name and does not move along.
	if s := entries["Bio-Eier"]; s.Name == "" || s.Category != nil || s.CategoryClock != nil {
		t.Errorf("entry of the new name = %+v, want one without a category", s)
	}

	if _, err := d.items.AddBatch(ctx, d.anna, listID,
		item.Batch{RecipeID: uuid.New(), Creates: []item.NewItem{newItem("Eier"), newItem("Mehl")}}, clock.Next()); err != nil {
		t.Fatalf("AddBatch: %v", err)
	}
	requireAssignment(t, d.entries(t, groupID)["Eier"], ptr(itemcategory.Chilled), assigned)
}

func TestSet_concurrent(t *testing.T) {
	d := newTestDB(t)
	const rounds = 20

	// together runs the functions at the same time and returns their errors.
	together := func(t *testing.T, fns ...func(ctx context.Context) error) []error {
		t.Helper()
		ctx, cancel := context.WithTimeout(context.Background(), waitTimeout)
		defer cancel()
		errs := make([]error, len(fns))
		var wg sync.WaitGroup
		for i, fn := range fns {
			wg.Go(func() { errs[i] = fn(ctx) })
		}
		wg.Wait()
		return errs
	}
	assign := func(groupID uuid.UUID, name string, c itemcategory.Category, clock item.HLC) func(context.Context) error {
		return func(ctx context.Context) error {
			_, err := d.categories.Set(ctx, d.anna, groupID, itemcategory.Assignment{Name: name, Category: &c, Clock: clock})
			return err
		}
	}

	t.Run("two assignments at once: the later clock wins", func(t *testing.T) {
		older, newer := clockAt(t, 1, "ben"), clockAt(t, 2, "anna")
		for range rounds {
			groupID := d.household(t)
			errs := together(t,
				assign(groupID, "Eier", itemcategory.Chilled, newer),
				assign(groupID, "eier", itemcategory.Pantry, older))
			if err := errors.Join(errs...); err != nil {
				t.Fatal(err)
			}
			found := d.entries(t, groupID)
			if len(found) != 1 {
				t.Fatalf("%d entries, want 1", len(found))
			}
			for _, s := range found {
				requireAssignment(t, s, ptr(itemcategory.Chilled), newer)
			}
		}
	})

	t.Run("an assignment that waited for a newer one loses and answers with it", func(t *testing.T) {
		ctx, cancel := context.WithTimeout(context.Background(), waitTimeout)
		defer cancel()
		groupID := d.household(t)
		tx, err := d.pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(context.Background()) }()
		newer := clockAt(t, 2, "anna")
		if _, _, err := suggestion.SetCategoryIn(ctx, sqlcgen.New(tx), suggestion.CategoryUpdate{
			GroupID: groupID, Name: "Eier", Category: ptr("chilled"), Clock: string(newer), SetAt: time.Now(),
		}); err != nil {
			t.Fatal(err)
		}

		type answer struct {
			s   suggestion.Suggestion
			err error
		}
		done := make(chan answer, 1)
		go func() {
			s, err := d.categories.Set(ctx, d.anna, groupID,
				itemcategory.Assignment{Name: "Eier", Category: ptr(itemcategory.Pantry), Clock: clockAt(t, 1, "ben")})
			done <- answer{s, err}
		}()
		d.waitForLock(ctx, t)
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}

		got := <-done
		if got.err != nil {
			t.Fatal(got.err)
		}
		requireAssignment(t, got.s, ptr(itemcategory.Chilled), newer)
	})

	t.Run("new items and recipe batches at the same time", func(t *testing.T) {
		clock, err := item.NewClock("test", time.Now)
		if err != nil {
			t.Fatal(err)
		}
		groupID := d.household(t)
		listID := d.list(t, groupID)
		batch := func(names ...string) func(context.Context) error {
			return func(ctx context.Context) error {
				b := item.Batch{RecipeID: uuid.New()}
				for _, name := range names {
					b.Creates = append(b.Creates, item.NewItem{ID: uuid.New(), Name: name})
				}
				_, err := d.items.AddBatch(ctx, d.anna, listID, b, clock.Next())
				return err
			}
		}
		for i := range rounds {
			// New names each round, so inserting is part of it.
			eggs, flour := fmt.Sprintf("Eier %d", i), fmt.Sprintf("Mehl %d", i)
			errs := together(t,
				batch(eggs, flour),
				batch(flour, eggs),
				assign(groupID, flour, itemcategory.Pantry, clockAt(t, 1, "anna")),
				assign(groupID, eggs, itemcategory.Chilled, clockAt(t, 1, "anna")),
				func(ctx context.Context) error {
					_, err := d.items.Create(ctx, d.anna, listID, item.NewItem{ID: uuid.New(), Name: eggs}, clock.Next())
					return err
				})
			if err := errors.Join(errs...); err != nil {
				t.Fatal(err)
			}
			entries := d.entries(t, groupID)
			requireAssignment(t, entries[eggs], ptr(itemcategory.Chilled), clockAt(t, 1, "anna"))
			requireAssignment(t, entries[flour], ptr(itemcategory.Pantry), clockAt(t, 1, "anna"))
		}
	})

	t.Run("the household is deleted or the entry forgotten at the same time", func(t *testing.T) {
		for range rounds {
			groupID := d.household(t)
			s := d.set(t, groupID, "Eier", ptr(itemcategory.Chilled), clockAt(t, 1, "anna"))
			errs := together(t,
				assign(groupID, "Eier", itemcategory.Pantry, clockAt(t, 2, "ben")),
				assign(groupID, "Mehl", itemcategory.Pantry, clockAt(t, 2, "ben")),
				func(ctx context.Context) error { return d.suggestions.Delete(ctx, d.anna, groupID, s.ID) },
				func(ctx context.Context) error { return d.groups.Delete(ctx, d.anna, groupID) })
			for i, err := range errs {
				gone := errors.Is(err, itemcategory.ErrGroupNotFound) || errors.Is(err, suggestion.ErrGroupNotFound)
				if err != nil && !gone {
					t.Fatalf("call %d: %v", i, err)
				}
			}
			if errs[3] != nil {
				t.Fatalf("delete group: %v", errs[3])
			}
		}
	})
}

// waitForLock returns once some connection waits for a lock.
func (d testDB) waitForLock(ctx context.Context, t *testing.T) {
	t.Helper()
	for {
		var waiting bool
		if err := d.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
			WHERE datname = current_database() AND wait_event_type = 'Lock')`).Scan(&waiting); err != nil {
			t.Fatalf("nobody waits for a lock: %v", err)
		}
		if waiting {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// The categories stand in the contract, in Go and in a CHECK; all three have
// to be the same.
func TestCategories_sameEverywhere(t *testing.T) {
	want := make([]string, len(itemcategory.Categories))
	for i, c := range itemcategory.Categories {
		want[i] = string(c)
	}

	data, err := os.ReadFile("../../../api/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	var contract struct {
		Components struct {
			Schemas map[string]struct {
				Enum []string `yaml:"enum"`
			} `yaml:"schemas"`
		} `yaml:"components"`
	}
	if err := yaml.Unmarshal(data, &contract); err != nil {
		t.Fatal(err)
	}
	if got := contract.Components.Schemas["ItemCategory"].Enum; !slices.Equal(got, want) {
		t.Errorf("contract = %q, want %q in this order", got, want)
	}

	pool := dbtest.NewPool(t)
	var def string
	if err := pool.QueryRow(context.Background(), `SELECT pg_get_constraintdef(oid) FROM pg_constraint
		WHERE conrelid = 'item_history'::regclass AND conname = 'item_history_category_check'`).Scan(&def); err != nil {
		t.Fatalf("read the CHECK: %v", err)
	}
	var got []string
	for _, m := range regexp.MustCompile(`'([^']*)'`).FindAllStringSubmatch(def, -1) {
		got = append(got, m[1])
	}
	if !slices.Equal(got, want) {
		t.Errorf("CHECK = %q, want %q", got, want)
	}
}

func TestMigration00016(t *testing.T) {
	pool := dbtest.NewEmptyPool(t)
	ctx := context.Background()
	sqlDB := stdlib.OpenDBFromPool(pool)
	t.Cleanup(func() { _ = sqlDB.Close() })
	provider, err := goose.NewProvider(goose.DialectPostgres, sqlDB, migrations.FS)
	if err != nil {
		t.Fatalf("create migration provider: %v", err)
	}
	if _, err := provider.UpTo(ctx, 15); err != nil {
		t.Fatalf("UpTo(15): %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO groups (name) VALUES ('WG')`); err != nil {
		t.Fatal(err)
	}
	// What the backend before 00016 writes; it still runs after a rollback.
	const oldInsert = `INSERT INTO item_history (group_id, normalized_name, display_name) SELECT id, $1, $1 FROM groups`
	if _, err := pool.Exec(ctx, oldInsert, "alt"); err != nil {
		t.Fatal(err)
	}

	if _, err := provider.UpTo(ctx, 16); err != nil {
		t.Fatalf("UpTo(16): %v", err)
	}
	if _, err := pool.Exec(ctx, oldInsert, "neu"); err != nil {
		t.Errorf("insert of an older backend: %v", err)
	}
	var unassigned int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM item_history WHERE category IS NULL AND category_clock IS NULL`).Scan(&unassigned); err != nil {
		t.Fatal(err)
	}
	if unassigned != 2 {
		t.Errorf("%d entries without category and clock, want 2", unassigned)
	}

	for _, tt := range []struct {
		name, set string
		ok        bool
	}{
		{"category with clock", `category = 'other', category_clock = 'x'`, true},
		{"clock only", `category = NULL, category_clock = 'x'`, true},
		{"category without clock", `category = 'other', category_clock = NULL`, false},
		{"unknown category", `category = 'toys', category_clock = 'x'`, false},
	} {
		_, err := pool.Exec(ctx, `UPDATE item_history SET `+tt.set, pgx.QueryExecModeSimpleProtocol)
		var pgErr *pgconn.PgError
		refused := errors.As(err, &pgErr) && pgErr.Code == checkViolation
		if tt.ok && err != nil || !tt.ok && !refused {
			t.Errorf("%s: error = %v, want accepted = %t", tt.name, err, tt.ok)
		}
	}

	if _, err := provider.DownTo(ctx, 15); err != nil {
		t.Fatalf("DownTo(15): %v", err)
	}
	var left int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM item_history`).Scan(&left); err != nil {
		t.Fatal(err)
	}
	if left != 2 {
		t.Errorf("%d entries after Down, want 2", left)
	}
	if _, err := provider.UpTo(ctx, 16); err != nil {
		t.Fatalf("second UpTo(16): %v", err)
	}
}
