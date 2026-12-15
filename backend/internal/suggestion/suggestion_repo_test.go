package suggestion_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"tuolino/db/migrations"
	"tuolino/internal/account"
	"tuolino/internal/group"
	"tuolino/internal/item"
	"tuolino/internal/list"
	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/platform/db/sqlcgen"
	"tuolino/internal/suggestion"
)

func newTestUser(t *testing.T, pool *pgxpool.Pool, name string) uuid.UUID {
	t.Helper()
	u, err := sqlcgen.New(pool).UpsertUserByGoogleSub(context.Background(), sqlcgen.UpsertUserByGoogleSubParams{
		GoogleSub:   "suggestion-test-" + name,
		Email:       name + "@example.com",
		DisplayName: name,
		NameGiven:   true,
	})
	if err != nil {
		t.Fatalf("create user %s: %v", name, err)
	}
	return u.ID
}

func floatPtr(v float64) *float64 { return &v }
func strPtr(s string) *string     { return &s }

func TestMigration00011Backfill(t *testing.T) {
	pool := dbtest.NewEmptyPool(t)
	ctx := context.Background()

	sqlDB := stdlib.OpenDBFromPool(pool)
	t.Cleanup(func() { _ = sqlDB.Close() })
	provider, err := goose.NewProvider(goose.DialectPostgres, sqlDB, migrations.FS)
	if err != nil {
		t.Fatalf("create migration provider: %v", err)
	}

	// Migrate to version 10 (just before 00011_item_history.sql).
	if _, err := provider.UpTo(ctx, 10); err != nil {
		t.Fatalf("UpTo(10): %v", err)
	}

	// Seed users, two groups, active & archived lists, duplicate items (with
	// case/whitespace/NFC-vs-NFD variants) and tombstones before running 00011.
	// Raw SQL instead of newTestUser: the current user queries need columns
	// that later migrations add.
	var anna uuid.UUID
	if err := pool.QueryRow(ctx, `INSERT INTO users (google_sub, email, display_name)
		VALUES ('suggestion-test-BackfillAnna', 'BackfillAnna@example.com', 'BackfillAnna') RETURNING id`).Scan(&anna); err != nil {
		t.Fatalf("create user: %v", err)
	}
	groupRepo := group.NewPostgresRepository(pool)
	groups := group.NewService(groupRepo, nil)
	g1, err := groups.Create(ctx, anna, "WG")
	if err != nil {
		t.Fatalf("create g1: %v", err)
	}
	g2, err := groups.Create(ctx, anna, "Familie")
	if err != nil {
		t.Fatalf("create g2: %v", err)
	}

	queries := sqlcgen.New(pool)
	activeList, err := queries.CreateList(ctx, sqlcgen.CreateListParams{GroupID: g1.ID, Name: "Supermarkt", Icon: "general"})
	if err != nil {
		t.Fatalf("create activeList: %v", err)
	}
	archivedList, err := queries.CreateList(ctx, sqlcgen.CreateListParams{GroupID: g1.ID, Name: "Archiv", Icon: "general"})
	if err != nil {
		t.Fatalf("create archivedList: %v", err)
	}
	if _, err := queries.SetListArchived(ctx, sqlcgen.SetListArchivedParams{ID: archivedList.ID, Archived: true}); err != nil {
		t.Fatalf("archive list: %v", err)
	}
	otherList, err := queries.CreateList(ctx, sqlcgen.CreateListParams{GroupID: g2.ID, Name: "Wochenmarkt", Icon: "general"})
	if err != nil {
		t.Fatalf("create otherList: %v", err)
	}

	t1 := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
	t2 := time.Date(2026, 5, 2, 10, 0, 0, 0, time.UTC)
	t3 := time.Date(2026, 5, 3, 10, 0, 0, 0, time.UTC)
	t4 := time.Date(2026, 5, 4, 10, 0, 0, 0, time.UTC)
	deletedAt := t2.Add(time.Hour)

	insertRaw := func(listID uuid.UUID, name string, qty *float64, unit *string, createdAt time.Time, del *time.Time) {
		t.Helper()
		_, err := pool.Exec(ctx, `
			INSERT INTO items (id, list_id, name, quantity, unit, created_by, created_at, updated_by, updated_at, deleted_at, field_clocks)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $6, $7, $8, '{}')
		`, uuid.New(), listID, name, qty, unit, anna, createdAt, del)
		if err != nil {
			t.Fatalf("insert raw item %q: %v", name, err)
		}
	}

	// Group 1: "Äpfel" in NFC (archived list), "a\u0308pfel" in NFD (tombstone),
	// "Äpfel" with 6 piece (active list), and newest "ÄPFEL" without quantity
	// (active list) — display_name comes from t4, quantity/unit from t3.
	insertRaw(archivedList.ID, "Äpfel", floatPtr(1), strPtr("kg"), t1, nil)
	insertRaw(activeList.ID, "a\u0308pfel", floatPtr(2), strPtr("kg"), t2, &deletedAt)
	insertRaw(activeList.ID, "Äpfel", floatPtr(6), strPtr("piece"), t3, nil)
	insertRaw(activeList.ID, "ÄPFEL", nil, nil, t4, nil)
	// Group 1: tombstone-only item on archived list still gets backfilled.
	insertRaw(archivedList.ID, "Grillkohle", floatPtr(3), strPtr("kg"), t2, &deletedAt)
	// Group 2: separate household keeps its own entry.
	insertRaw(otherList.ID, "Äpfel", floatPtr(500), strPtr("g"), t1, nil)

	// Now apply migration 00011.
	if _, err := provider.Up(ctx); err != nil {
		t.Fatalf("Up() to 11: %v", err)
	}

	repo := suggestion.NewPostgresRepository(queries)
	g1Suggs, err := repo.ListForGroup(ctx, g1.ID, suggestion.MaxSuggestions)
	if err != nil {
		t.Fatalf("ListForGroup(g1): %v", err)
	}
	if len(g1Suggs) != 2 {
		t.Fatalf("len(g1Suggs) = %d, want 2; got %+v", len(g1Suggs), g1Suggs)
	}
	// Ordered by last_used_at DESC: ÄPFEL (t4) first, Grillkohle (t2) second.
	if g1Suggs[0].UseCount != 4 || !g1Suggs[0].LastUsedAt.Equal(t4) || g1Suggs[0].Name != "ÄPFEL" {
		t.Errorf("g1Suggs[0] = %+v, want useCount=4 lastUsedAt=%v name='ÄPFEL'", g1Suggs[0], t4)
	}
	if g1Suggs[0].Quantity == nil || *g1Suggs[0].Quantity != 6 || g1Suggs[0].Unit == nil || *g1Suggs[0].Unit != "piece" {
		t.Errorf("g1Suggs[0] qty/unit = (%v, %v), want (6, piece)", g1Suggs[0].Quantity, g1Suggs[0].Unit)
	}
	if g1Suggs[1].Name != "Grillkohle" || g1Suggs[1].UseCount != 1 || !g1Suggs[1].LastUsedAt.Equal(t2) {
		t.Errorf("g1Suggs[1] = %+v, want Grillkohle count=1", g1Suggs[1])
	}

	g2Suggs, err := repo.ListForGroup(ctx, g2.ID, suggestion.MaxSuggestions)
	if err != nil {
		t.Fatalf("ListForGroup(g2): %v", err)
	}
	if len(g2Suggs) != 1 || g2Suggs[0].UseCount != 1 || g2Suggs[0].Quantity == nil || *g2Suggs[0].Quantity != 500 {
		t.Errorf("g2Suggs = %+v, want 1 entry with qty 500", g2Suggs)
	}

	// Verify Down migration cleanly drops both table and helper function.
	if _, err := provider.DownTo(ctx, 10); err != nil {
		t.Fatalf("DownTo(10): %v", err)
	}
}

func TestPostgresRepository(t *testing.T) {
	pool := dbtest.NewPool(t)
	ctx := context.Background()
	queries := sqlcgen.New(pool)
	groupRepo := group.NewPostgresRepository(pool)
	groups := group.NewService(groupRepo, nil)
	lists := list.NewService(list.NewPostgresRepository(pool), groupRepo, nil)
	items := item.NewService(item.NewPostgresRepository(pool), lists, nil)
	accounts := account.NewService(account.NewPostgresRepository(pool), nil)
	repo := suggestion.NewPostgresRepository(queries)
	svc := suggestion.NewService(repo, groupRepo)

	t.Run("normalization, upsert quantity preservation, update quantity, and delete", func(t *testing.T) {
		anna := newTestUser(t, pool, "NormAnna")
		g1, err := groups.Create(ctx, anna, "WG")
		if err != nil {
			t.Fatalf("create g1: %v", err)
		}
		g2, err := groups.Create(ctx, anna, "Andere")
		if err != nil {
			t.Fatalf("create g2: %v", err)
		}

		t1 := time.Date(2026, 6, 1, 10, 0, 0, 0, time.UTC)
		t2 := time.Date(2026, 6, 2, 10, 0, 0, 0, time.UTC)
		t3 := time.Date(2026, 6, 3, 10, 0, 0, 0, time.UTC)

		// 1. Initial insert with quantity 2 l.
		if err := suggestion.RecordIn(ctx, queries, suggestion.Record{
			GroupID: g1.ID, Name: "Bio  Hafermilch", Quantity: floatPtr(2), Unit: strPtr("l"), UsedAt: t1,
		}); err != nil {
			t.Fatalf("first RecordIn: %v", err)
		}
		// 2. Same name with different case/whitespace and NULL quantity: keeps 2 l, increments count, updates display_name & last_used_at.
		if err := suggestion.RecordIn(ctx, queries, suggestion.Record{
			GroupID: g1.ID, Name: "bio hafermilch", Quantity: nil, Unit: nil, UsedAt: t2,
		}); err != nil {
			t.Fatalf("second RecordIn: %v", err)
		}
		// 3. NFC vs NFD for umlaut: "Äpfel" vs "A\u0308pfel".
		if err := suggestion.RecordIn(ctx, queries, suggestion.Record{
			GroupID: g1.ID, Name: "Äpfel", Quantity: floatPtr(1), Unit: strPtr("kg"), UsedAt: t1,
		}); err != nil {
			t.Fatalf("NFC RecordIn: %v", err)
		}
		if err := suggestion.RecordIn(ctx, queries, suggestion.Record{
			GroupID: g1.ID, Name: "A\u0308pfel", Quantity: floatPtr(500), Unit: strPtr("g"), UsedAt: t3,
		}); err != nil {
			t.Fatalf("NFD RecordIn: %v", err)
		}

		got, err := svc.ListForGroup(ctx, anna, g1.ID)
		if err != nil {
			t.Fatalf("ListForGroup: %v", err)
		}
		if len(got) != 2 {
			t.Fatalf("len = %d, want 2; got %+v", len(got), got)
		}
		// Most recent first: Äpfel (t3), then bio hafermilch (t2).
		if got[0].UseCount != 2 || got[0].Quantity == nil || *got[0].Quantity != 500 || got[0].Unit == nil || *got[0].Unit != "g" {
			t.Errorf("got[0] (Äpfel) = %+v, want count=2 qty=500 unit=g", got[0])
		}
		if got[1].Name != "bio hafermilch" || got[1].UseCount != 2 || got[1].Quantity == nil || *got[1].Quantity != 2 || got[1].Unit == nil || *got[1].Unit != "l" {
			t.Errorf("got[1] (hafermilch) = %+v, want name='bio hafermilch' count=2 qty=2 unit=l", got[1])
		}

		// UpdateQuantityIn changes quantity/unit without incrementing use_count.
		if err := suggestion.UpdateQuantityIn(ctx, queries, suggestion.QuantityUpdate{
			GroupID: g1.ID, Name: "BIO   HAFERMILCH", Quantity: floatPtr(3), Unit: strPtr("pack"),
		}); err != nil {
			t.Fatalf("UpdateQuantityIn: %v", err)
		}
		got, err = svc.ListForGroup(ctx, anna, g1.ID)
		if err != nil {
			t.Fatalf("ListForGroup after update: %v", err)
		}
		if got[1].UseCount != 2 || got[1].Quantity == nil || *got[1].Quantity != 3 || got[1].Unit == nil || *got[1].Unit != "pack" {
			t.Errorf("after UpdateQuantityIn got[1] = %+v, want count=2 qty=3 unit=pack", got[1])
		}

		// UpdateQuantityIn with nil quantity leaves the remembered quantity/unit intact.
		if err := suggestion.UpdateQuantityIn(ctx, queries, suggestion.QuantityUpdate{
			GroupID: g1.ID, Name: "BIO HAFERMILCH", Quantity: nil, Unit: nil,
		}); err != nil {
			t.Fatalf("UpdateQuantityIn(nil): %v", err)
		}
		got, err = svc.ListForGroup(ctx, anna, g1.ID)
		if err != nil {
			t.Fatalf("ListForGroup after nil update: %v", err)
		}
		if got[1].Quantity == nil || *got[1].Quantity != 3 || got[1].Unit == nil || *got[1].Unit != "pack" {
			t.Errorf("after nil UpdateQuantityIn got[1] = %+v, want qty=3 unit=pack unchanged", got[1])
		}

		// Initial insert with unit but NULL quantity stores NULL for unit as well.
		if err := suggestion.RecordIn(ctx, queries, suggestion.Record{
			GroupID: g2.ID, Name: "Wasser", Quantity: nil, Unit: strPtr("l"), UsedAt: t1,
		}); err != nil {
			t.Fatalf("RecordIn(nil qty, unit l): %v", err)
		}
		g2Got, err := svc.ListForGroup(ctx, anna, g2.ID)
		if err != nil {
			t.Fatalf("ListForGroup(g2): %v", err)
		}
		if len(g2Got) != 1 || g2Got[0].Quantity != nil || g2Got[0].Unit != nil {
			t.Errorf("g2Got = %+v, want single entry with nil qty and nil unit", g2Got)
		}

		// Deleting from another group does not affect g1's suggestion.
		if err := svc.Delete(ctx, anna, g2.ID, got[0].ID); err != nil {
			t.Fatalf("Delete from g2: %v", err)
		}
		afterWrongGroup, err := svc.ListForGroup(ctx, anna, g1.ID)
		if err != nil || len(afterWrongGroup) != 2 {
			t.Fatalf("after wrong-group delete len=%d err=%v, want 2", len(afterWrongGroup), err)
		}

		// Deleting from g1 removes it; second delete is idempotent.
		if err := svc.Delete(ctx, anna, g1.ID, got[0].ID); err != nil {
			t.Fatalf("Delete: %v", err)
		}
		if err := svc.Delete(ctx, anna, g1.ID, got[0].ID); err != nil {
			t.Fatalf("second Delete: %v", err)
		}
		afterDel, err := svc.ListForGroup(ctx, anna, g1.ID)
		if err != nil || len(afterDel) != 1 {
			t.Fatalf("after delete len=%d err=%v, want 1", len(afterDel), err)
		}

		// UpdateQuantityIn on a forgotten entry is a no-op (does not resurrect it).
		if err := suggestion.UpdateQuantityIn(ctx, queries, suggestion.QuantityUpdate{
			GroupID: g1.ID, Name: "Äpfel", Quantity: floatPtr(4), Unit: strPtr("kg"),
		}); err != nil {
			t.Fatalf("UpdateQuantityIn on forgotten: %v", err)
		}
		afterNoop, err := svc.ListForGroup(ctx, anna, g1.ID)
		if err != nil || len(afterNoop) != 1 {
			t.Fatalf("after noop update len=%d err=%v, want 1", len(afterNoop), err)
		}
	})

	t.Run("item.Service Create retry does not double-count and Update syncs quantity", func(t *testing.T) {
		anna := newTestUser(t, pool, "ItemSvcAnna")
		g, err := groups.Create(ctx, anna, "Haushalt")
		if err != nil {
			t.Fatalf("create group: %v", err)
		}
		l, err := lists.Create(ctx, anna, g.ID, "Einkauf", list.IconGeneral)
		if err != nil {
			t.Fatalf("create list: %v", err)
		}
		clock, err := item.NewClock("test-node", time.Now)
		if err != nil {
			t.Fatalf("new clock: %v", err)
		}

		itemID := uuid.New()
		unit := item.UnitLiter
		_, err = items.Create(ctx, anna, l.ID, item.NewItem{
			ID:       itemID,
			Name:     "Vollmilch",
			Quantity: floatPtr(1),
			Unit:     &unit,
		}, clock.Next())
		if err != nil {
			t.Fatalf("first Create: %v", err)
		}
		// Retry with the same ID (ErrIDTaken path).
		_, err = items.Create(ctx, anna, l.ID, item.NewItem{
			ID:       itemID,
			Name:     "Vollmilch",
			Quantity: floatPtr(1),
			Unit:     &unit,
		}, clock.Next())
		if err != nil {
			t.Fatalf("retry Create: %v", err)
		}

		got, err := svc.ListForGroup(ctx, anna, g.ID)
		if err != nil {
			t.Fatalf("ListForGroup: %v", err)
		}
		if len(got) != 1 || got[0].UseCount != 1 {
			t.Fatalf("after retry got = %+v, want 1 entry with useCount=1", got)
		}

		// Update quantity via item.Service.Update.
		_, err = items.Update(ctx, anna, itemID, item.Change{
			Quantity: item.Some(floatPtr(2)),
		}, clock.Next())
		if err != nil {
			t.Fatalf("Update: %v", err)
		}
		got, err = svc.ListForGroup(ctx, anna, g.ID)
		if err != nil {
			t.Fatalf("ListForGroup after update: %v", err)
		}
		if len(got) != 1 || got[0].UseCount != 1 || got[0].Quantity == nil || *got[0].Quantity != 2 || got[0].Unit == nil || *got[0].Unit != "l" {
			t.Fatalf("after Update got = %+v, want useCount=1 qty=2 unit=l", got)
		}
	})

	t.Run("RecordRenameIn does not count a use and keeps the remembered quantity (#281)", func(t *testing.T) {
		anna := newTestUser(t, pool, "RenameAnna")
		g, err := groups.Create(ctx, anna, "Rename")
		if err != nil {
			t.Fatalf("create group: %v", err)
		}
		t1 := time.Date(2026, 6, 1, 10, 0, 0, 0, time.UTC)
		t2 := time.Date(2026, 6, 2, 10, 0, 0, 0, time.UTC)
		for _, rec := range []suggestion.Record{
			{GroupID: g.ID, Name: "Milch", Quantity: floatPtr(1), Unit: strPtr("l"), UsedAt: t1},
			{GroupID: g.ID, Name: "Milch", Quantity: floatPtr(1), Unit: strPtr("l"), UsedAt: t1},
			{GroupID: g.ID, Name: "Hafermilch", Quantity: floatPtr(3), Unit: strPtr("l"), UsedAt: t1},
		} {
			if err := suggestion.RecordIn(ctx, queries, rec); err != nil {
				t.Fatalf("RecordIn: %v", err)
			}
		}
		list := func() map[string]suggestion.Suggestion {
			got, err := svc.ListForGroup(ctx, anna, g.ID)
			if err != nil {
				t.Fatalf("ListForGroup: %v", err)
			}
			m := map[string]suggestion.Suggestion{}
			for _, e := range got {
				m[e.Name] = e
			}
			return m
		}

		// Rename to a new name: new entry with use_count 1, old one untouched.
		if err := suggestion.RecordRenameIn(ctx, queries, suggestion.Record{
			GroupID: g.ID, Name: "Bio Milch", Quantity: floatPtr(2), Unit: strPtr("l"), UsedAt: t2,
		}); err != nil {
			t.Fatalf("RecordRenameIn new: %v", err)
		}
		m := list()
		if len(m) != 3 {
			t.Fatalf("entries = %d, want 3", len(m))
		}
		if e := m["Bio Milch"]; e.UseCount != 1 || e.Quantity == nil || *e.Quantity != 2 {
			t.Errorf("new entry = %+v", e)
		}
		if e := m["Milch"]; e.UseCount != 2 || !e.LastUsedAt.Equal(t1) {
			t.Errorf("old entry changed: %+v", e)
		}

		// Rename onto an existing entry: use_count and quantity stay,
		// display_name and last_used_at update (case-only differs in key? no, same key).
		if err := suggestion.RecordRenameIn(ctx, queries, suggestion.Record{
			GroupID: g.ID, Name: "hafermilch", Quantity: floatPtr(9), Unit: strPtr("kg"), UsedAt: t2,
		}); err != nil {
			t.Fatalf("RecordRenameIn existing: %v", err)
		}
		m = list()
		if len(m) != 3 {
			t.Fatalf("entries after case-only rename = %d, want 3", len(m))
		}
		e, ok := m["hafermilch"]
		if !ok || e.UseCount != 1 || e.Quantity == nil || *e.Quantity != 3 || e.Unit == nil || *e.Unit != "l" || !e.LastUsedAt.Equal(t2) {
			t.Errorf("existing entry = %+v (ok=%v)", e, ok)
		}

		// Rename without quantity: new entry has NULL quantity and unit.
		if err := suggestion.RecordRenameIn(ctx, queries, suggestion.Record{
			GroupID: g.ID, Name: "Sojamilch", Quantity: nil, Unit: strPtr("l"), UsedAt: t2,
		}); err != nil {
			t.Fatalf("RecordRenameIn nil qty: %v", err)
		}
		if e := list()["Sojamilch"]; e.Quantity != nil || e.Unit != nil || e.UseCount != 1 {
			t.Errorf("nil-quantity entry = %+v", e)
		}
	})

	t.Run("caps ListForGroup at MaxSuggestions (500) most recent entries", func(t *testing.T) {
		anna := newTestUser(t, pool, "CapAnna")
		g, err := groups.Create(ctx, anna, "Gross")
		if err != nil {
			t.Fatalf("create group: %v", err)
		}

		base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
		const total = 510
		for i := range total {
			if err := suggestion.RecordIn(ctx, queries, suggestion.Record{
				GroupID: g.ID,
				Name:    fmt.Sprintf("Artikel %03d", i),
				UsedAt:  base.Add(time.Duration(i) * time.Minute),
			}); err != nil {
				t.Fatalf("RecordIn %d: %v", i, err)
			}
		}

		got, err := svc.ListForGroup(ctx, anna, g.ID)
		if err != nil {
			t.Fatalf("ListForGroup: %v", err)
		}
		if len(got) != suggestion.MaxSuggestions {
			t.Fatalf("len = %d, want %d", len(got), suggestion.MaxSuggestions)
		}
		if got[0].Name != "Artikel 509" || got[len(got)-1].Name != "Artikel 010" {
			t.Errorf("first=%q last=%q, want Artikel 509 .. Artikel 010", got[0].Name, got[len(got)-1].Name)
		}
	})

	t.Run("ON DELETE CASCADE on group deletion and account deletion (#252)", func(t *testing.T) {
		anna := newTestUser(t, pool, "CascadeAnna")
		ben := newTestUser(t, pool, "CascadeBen")

		// 1. Direct group deletion cascades item_history.
		gDirect, err := groups.Create(ctx, anna, "DirektWeg")
		if err != nil {
			t.Fatalf("create gDirect: %v", err)
		}
		if err := suggestion.RecordIn(ctx, queries, suggestion.Record{
			GroupID: gDirect.ID, Name: "Kaffee", UsedAt: time.Now().UTC(),
		}); err != nil {
			t.Fatalf("RecordIn gDirect: %v", err)
		}
		if err := groups.Delete(ctx, anna, gDirect.ID); err != nil {
			t.Fatalf("delete gDirect: %v", err)
		}
		var count int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM item_history WHERE group_id = $1`, gDirect.ID).Scan(&count); err != nil {
			t.Fatalf("count gDirect history: %v", err)
		}
		if count != 0 {
			t.Errorf("gDirect history rows = %d, want 0", count)
		}

		// 2. Account deletion: solo group is deleted (history cascades),
		// shared group is transferred to Ben (history stays).
		gSolo, err := groups.Create(ctx, anna, "Allein")
		if err != nil {
			t.Fatalf("create gSolo: %v", err)
		}
		gShared, err := groups.Create(ctx, anna, "Geteilt")
		if err != nil {
			t.Fatalf("create gShared: %v", err)
		}
		if err := groupRepo.AddMember(ctx, gShared.ID, ben, group.RoleMember); err != nil {
			t.Fatalf("add ben to gShared: %v", err)
		}
		if err := suggestion.RecordIn(ctx, queries, suggestion.Record{
			GroupID: gSolo.ID, Name: "Tee", UsedAt: time.Now().UTC(),
		}); err != nil {
			t.Fatalf("RecordIn gSolo: %v", err)
		}
		if err := suggestion.RecordIn(ctx, queries, suggestion.Record{
			GroupID: gShared.ID, Name: "Käse", UsedAt: time.Now().UTC(),
		}); err != nil {
			t.Fatalf("RecordIn gShared: %v", err)
		}

		if err := accounts.Delete(ctx, anna, account.Request{
			Successors:     []account.Successor{{GroupID: gShared.ID, UserID: ben}},
			DeleteGroupIDs: []uuid.UUID{gSolo.ID},
		}); err != nil {
			t.Fatalf("accounts.Delete: %v", err)
		}

		if err := pool.QueryRow(ctx, `SELECT count(*) FROM item_history WHERE group_id = $1`, gSolo.ID).Scan(&count); err != nil {
			t.Fatalf("count gSolo history: %v", err)
		}
		if count != 0 {
			t.Errorf("gSolo history rows after account delete = %d, want 0", count)
		}

		sharedSuggs, err := svc.ListForGroup(ctx, ben, gShared.ID)
		if err != nil {
			t.Fatalf("ListForGroup(gShared) as ben: %v", err)
		}
		if len(sharedSuggs) != 1 || sharedSuggs[0].Name != "Käse" {
			t.Errorf("gShared suggestions after transfer = %+v, want [Käse]", sharedSuggs)
		}
	})
}
