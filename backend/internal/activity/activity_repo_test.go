package activity

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/group"
	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/platform/db/sqlcgen"
)

func newTestList(t *testing.T, q *sqlcgen.Queries, groupID uuid.UUID, name string) sqlcgen.List {
	t.Helper()
	l, err := q.CreateList(context.Background(), sqlcgen.CreateListParams{
		GroupID: groupID,
		Name:    name,
		Icon:    "general",
	})
	if err != nil {
		t.Fatalf("create list %s: %v", name, err)
	}
	return l
}

func newTestUser(t *testing.T, pool *pgxpool.Pool, name string, avatar *string) uuid.UUID {
	t.Helper()
	u, err := sqlcgen.New(pool).UpsertUserByGoogleSub(context.Background(), sqlcgen.UpsertUserByGoogleSubParams{
		GoogleSub:   "activity-test-" + name,
		Email:       name + "@example.com",
		DisplayName: name,
		NameGiven:   true,
		AvatarURL:   avatar,
	})
	if err != nil {
		t.Fatalf("create user %s: %v", name, err)
	}
	return u.ID
}

func strPtr(s string) *string { return &s }
func intPtr(n int) *int       { return &n }

func TestPostgresRepository(t *testing.T) {
	pool := dbtest.NewPool(t)
	ctx := context.Background()
	queries := sqlcgen.New(pool)
	groupRepo := group.NewPostgresRepository(pool)
	groups := group.NewService(groupRepo, nil)
	repo := NewPostgresRepository(queries)
	svc := NewService(repo, groupRepo)

	t.Run("paging with identical timestamps, archived lists, and pre-join visibility", func(t *testing.T) {
		avatar := "https://example.com/anna.png"
		anna := newTestUser(t, pool, "Anna", &avatar)
		ben := newTestUser(t, pool, "Ben", nil)

		g, err := groups.Create(ctx, anna, "WG")
		if err != nil {
			t.Fatalf("create group: %v", err)
		}
		activeList := newTestList(t, queries, g.ID, "Supermarkt")
		archivedList := newTestList(t, queries, g.ID, "Party")

		// Two entries with the exact same timestamp test the (created_at, id) tie-breaker.
		tOld := time.Date(2026, 6, 10, 10, 0, 0, 0, time.UTC)
		tSame := time.Date(2026, 6, 10, 11, 0, 0, 0, time.UTC)
		tNew := time.Date(2026, 6, 10, 12, 0, 0, 0, time.UTC)

		eOld, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: archivedList.ID, ActorID: &anna,
			Kind: KindAdded, ItemName: strPtr("Chips"), CreatedAt: tOld,
		})
		if err != nil {
			t.Fatalf("create eOld: %v", err)
		}
		eTie1, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: activeList.ID, ActorID: &anna,
			Kind: KindChecked, ItemName: strPtr("Milch"), CreatedAt: tSame,
		})
		if err != nil {
			t.Fatalf("create eTie1: %v", err)
		}
		eTie2, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: activeList.ID, ActorID: &anna,
			Kind: KindCheckedRemoved, Detail: &Detail{Count: intPtr(3)}, CreatedAt: tSame,
		})
		if err != nil {
			t.Fatalf("create eTie2: %v", err)
		}
		eNew, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: activeList.ID, ActorID: &anna,
			Kind: KindMoved, ItemName: strPtr("Brot"),
			Detail: &Detail{FromListID: &archivedList.ID}, CreatedAt: tNew,
		})
		if err != nil {
			t.Fatalf("create eNew: %v", err)
		}

		// Archive the list and add Ben AFTER the entries were written.
		if _, err := queries.SetListArchived(ctx, sqlcgen.SetListArchivedParams{ID: archivedList.ID, Archived: true}); err != nil {
			t.Fatalf("archive list: %v", err)
		}
		if err := groupRepo.AddMember(ctx, g.ID, ben, group.RoleMember); err != nil {
			t.Fatalf("add ben: %v", err)
		}

		// Ben pages through all 4 entries with limit=2 (splits right between the two tied timestamps).
		page1, err := svc.ListForGroup(ctx, ben, g.ID, "", 2)
		if err != nil {
			t.Fatalf("page1: %v", err)
		}
		if len(page1.Entries) != 2 || page1.NextCursor == "" {
			t.Fatalf("page1 len=%d nextCursor=%q, want 2 and non-empty", len(page1.Entries), page1.NextCursor)
		}
		if page1.Entries[0].ID != eNew.ID {
			t.Errorf("page1[0].ID = %v, want %v", page1.Entries[0].ID, eNew.ID)
		}
		if page1.Entries[0].ActorName != "Anna" || page1.Entries[0].ActorAvatarURL != avatar {
			t.Errorf("actor = (%q, %q), want (Anna, %q)", page1.Entries[0].ActorName, page1.Entries[0].ActorAvatarURL, avatar)
		}
		if page1.Entries[0].Detail == nil || page1.Entries[0].Detail.FromListID == nil || *page1.Entries[0].Detail.FromListID != archivedList.ID {
			t.Errorf("page1[0].Detail = %+v, want fromListId=%v", page1.Entries[0].Detail, archivedList.ID)
		}

		page2, err := svc.ListForGroup(ctx, ben, g.ID, page1.NextCursor, 2)
		if err != nil {
			t.Fatalf("page2: %v", err)
		}
		if len(page2.Entries) != 2 || page2.NextCursor != "" {
			t.Fatalf("page2 len=%d nextCursor=%q, want 2 and empty", len(page2.Entries), page2.NextCursor)
		}

		// Verify all 4 entries appeared exactly once and in descending (created_at, id) order.
		all := append(page1.Entries, page2.Entries...)
		if all[3].ID != eOld.ID {
			t.Errorf("oldest entry = %v, want %v (archived list entry)", all[3].ID, eOld.ID)
		}
		wantTieFirst, wantTieSecond := eTie2.ID, eTie1.ID
		if eTie1.ID.String() > eTie2.ID.String() {
			wantTieFirst, wantTieSecond = eTie1.ID, eTie2.ID
		}
		if all[1].ID != wantTieFirst || all[2].ID != wantTieSecond {
			t.Errorf("tie order = [%v, %v], want [%v, %v]", all[1].ID, all[2].ID, wantTieFirst, wantTieSecond)
		}
	})

	t.Run("DeleteForListIn removes a list's entries and listDeleted survives after the list is gone", func(t *testing.T) {
		owner := newTestUser(t, pool, "CascadeOwner", nil)
		g, err := groups.Create(ctx, owner, "CascadeGroup")
		if err != nil {
			t.Fatalf("create group: %v", err)
		}
		l1 := newTestList(t, queries, g.ID, "Keep")
		l2 := newTestList(t, queries, g.ID, "Drop")
		now := time.Date(2026, 6, 15, 10, 0, 0, 0, time.UTC)
		if _, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: l1.ID, ActorID: &owner, Kind: KindAdded, ItemName: strPtr("Apfel"), CreatedAt: now,
		}); err != nil {
			t.Fatalf("create l1 entry: %v", err)
		}
		if _, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: l2.ID, ActorID: &owner, Kind: KindAdded, ItemName: strPtr("Birne"), CreatedAt: now.Add(time.Second),
		}); err != nil {
			t.Fatalf("create l2 entry: %v", err)
		}

		// Simulate list deletion: delete list row, drop earlier entries, record listDeleted.
		if _, err := queries.DeleteList(ctx, l2.ID); err != nil {
			t.Fatalf("delete l2: %v", err)
		}
		if err := DeleteForListIn(ctx, queries, l2.ID); err != nil {
			t.Fatalf("DeleteForListIn: %v", err)
		}
		if _, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: l2.ID, ActorID: &owner, Kind: KindListDeleted, ListName: strPtr("Drop"), CreatedAt: now.Add(2 * time.Second),
		}); err != nil {
			t.Fatalf("create listDeleted entry: %v", err)
		}

		page, err := svc.ListForGroup(ctx, owner, g.ID, "", 10)
		if err != nil {
			t.Fatalf("list activity: %v", err)
		}
		if len(page.Entries) != 2 {
			t.Fatalf("entries = %+v, want listDeleted for l2 and item entry for l1", page.Entries)
		}
		if page.Entries[0].Kind != KindListDeleted || page.Entries[0].ListID != l2.ID ||
			page.Entries[0].ListName == nil || *page.Entries[0].ListName != "Drop" || page.Entries[0].ItemName != nil {
			t.Errorf("entries[0] = %+v, want listDeleted for l2 with ListName=Drop", page.Entries[0])
		}
		if page.Entries[1].ListID != l1.ID || page.Entries[1].Kind != KindAdded {
			t.Errorf("entries[1] = %+v, want l1 added entry", page.Entries[1])
		}
	})

	t.Run("deleting an actor leaves actor fields empty", func(t *testing.T) {
		owner := newTestUser(t, pool, "StayOwner", nil)
		leaverAvatar := "https://example.com/leaver.png"
		leaver := newTestUser(t, pool, "DeletedUser", &leaverAvatar)

		g, err := groups.Create(ctx, owner, "ActorGroup")
		if err != nil {
			t.Fatalf("create group: %v", err)
		}
		if err := groupRepo.AddMember(ctx, g.ID, leaver, group.RoleMember); err != nil {
			t.Fatalf("add leaver: %v", err)
		}
		l := newTestList(t, queries, g.ID, "Liste")
		if _, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: l.ID, ActorID: &leaver,
			Kind: KindAdded, ItemName: strPtr("Kaffee"), CreatedAt: time.Now().UTC(),
		}); err != nil {
			t.Fatalf("create entry: %v", err)
		}

		if _, err := pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, leaver); err != nil {
			t.Fatalf("delete user: %v", err)
		}

		page, err := svc.ListForGroup(ctx, owner, g.ID, "", 10)
		if err != nil {
			t.Fatalf("list activity: %v", err)
		}
		if len(page.Entries) != 1 {
			t.Fatalf("len(entries) = %d, want 1", len(page.Entries))
		}
		e := page.Entries[0]
		if e.ActorID != nil || e.ActorName != "" || e.ActorAvatarURL != "" {
			t.Errorf("actor = (%v, %q, %q), want nil and empty strings", e.ActorID, e.ActorName, e.ActorAvatarURL)
		}
	})

	t.Run("DeleteOld removes entries older than 30 days", func(t *testing.T) {
		owner := newTestUser(t, pool, "CleanupOwner", nil)
		g, err := groups.Create(ctx, owner, "CleanupGroup")
		if err != nil {
			t.Fatalf("create group: %v", err)
		}
		l := newTestList(t, queries, g.ID, "Liste")

		now := time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)
		oldTime := now.Add(-Retention - time.Minute)
		recentTime := now.Add(-Retention + time.Minute)

		if _, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: l.ID, ActorID: &owner, Kind: KindAdded, ItemName: strPtr("Alt"), CreatedAt: oldTime,
		}); err != nil {
			t.Fatalf("create old entry: %v", err)
		}
		recent, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: l.ID, ActorID: &owner, Kind: KindAdded, ItemName: strPtr("Neu"), CreatedAt: recentTime,
		})
		if err != nil {
			t.Fatalf("create recent entry: %v", err)
		}

		cleanupSvc := NewService(repo, groupRepo)
		cleanupSvc.now = func() time.Time { return now }

		deleted, err := cleanupSvc.DeleteOld(ctx)
		if err != nil {
			t.Fatalf("DeleteOld: %v", err)
		}
		if deleted < 1 {
			t.Errorf("deleted = %d, want >= 1", deleted)
		}

		page, err := svc.ListForGroup(ctx, owner, g.ID, "", 10)
		if err != nil {
			t.Fatalf("list activity: %v", err)
		}
		if len(page.Entries) != 1 || page.Entries[0].ID != recent.ID {
			t.Errorf("remaining entries = %+v, want only recent (%v)", page.Entries, recent.ID)
		}
	})

	t.Run("check constraints enforce item_name and list_name per kind and round trip list_name", func(t *testing.T) {
		owner := newTestUser(t, pool, "ConstraintOwner", nil)
		g, err := groups.Create(ctx, owner, "ConstraintGroup")
		if err != nil {
			t.Fatalf("create group: %v", err)
		}
		l := newTestList(t, queries, g.ID, "Liste")

		// checkedRemoved must not have item_name or list_name
		if _, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: l.ID, ActorID: &owner,
			Kind: KindCheckedRemoved, ItemName: strPtr("Milch"), CreatedAt: time.Now().UTC(),
		}); err == nil {
			t.Errorf("expected CHECK violation for checkedRemoved with item_name")
		}
		if _, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: l.ID, ActorID: &owner,
			Kind: KindCheckedRemoved, ListName: strPtr("Liste"), CreatedAt: time.Now().UTC(),
		}); err == nil {
			t.Errorf("expected CHECK violation for checkedRemoved with list_name")
		}
		// added must have item_name and no list_name
		if _, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: l.ID, ActorID: &owner,
			Kind: KindAdded, ItemName: nil, CreatedAt: time.Now().UTC(),
		}); err == nil {
			t.Errorf("expected CHECK violation for added without item_name")
		}
		if _, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: l.ID, ActorID: &owner,
			Kind: KindAdded, ItemName: strPtr("Milch"), ListName: strPtr("Liste"), CreatedAt: time.Now().UTC(),
		}); err == nil {
			t.Errorf("expected CHECK violation for added with list_name")
		}
		// list kinds must have list_name and no item_name
		if _, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: l.ID, ActorID: &owner,
			Kind: KindListCreated, ListName: nil, CreatedAt: time.Now().UTC(),
		}); err == nil {
			t.Errorf("expected CHECK violation for listCreated without list_name")
		}
		if _, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: l.ID, ActorID: &owner,
			Kind: KindListCreated, ListName: strPtr("Liste"), ItemName: strPtr("Milch"), CreatedAt: time.Now().UTC(),
		}); err == nil {
			t.Errorf("expected CHECK violation for listCreated with item_name")
		}
		// valid listRenamed round trip
		created, err := CreateIn(ctx, queries, NewEntry{
			GroupID: g.ID, ListID: l.ID, ActorID: &owner,
			Kind: KindListRenamed, ListName: strPtr("Getränke"),
			Detail: &Detail{FromName: strPtr("Liste")}, CreatedAt: time.Now().UTC(),
		})
		if err != nil {
			t.Fatalf("create listRenamed: %v", err)
		}
		if created.ListName == nil || *created.ListName != "Getränke" || created.ItemName != nil ||
			created.Detail == nil || created.Detail.FromName == nil || *created.Detail.FromName != "Liste" {
			t.Errorf("created listRenamed = %+v, want ListName=Getränke and FromName=Liste", created)
		}
		page, err := svc.ListForGroup(ctx, owner, g.ID, "", 10)
		if err != nil {
			t.Fatalf("ListForGroup: %v", err)
		}
		if len(page.Entries) != 1 || page.Entries[0].ListName == nil || *page.Entries[0].ListName != "Getränke" ||
			page.Entries[0].Detail == nil || page.Entries[0].Detail.FromName == nil || *page.Entries[0].Detail.FromName != "Liste" {
			t.Errorf("read back entries = %+v, want listRenamed with ListName and FromName", page.Entries)
		}
	})

	t.Run("recipeAdded names neither item nor list and round trips its recipe", func(t *testing.T) {
		owner := newTestUser(t, pool, "RecipeOwner", nil)
		g, err := groups.Create(ctx, owner, "RecipeGroup")
		if err != nil {
			t.Fatalf("create group: %v", err)
		}
		l := newTestList(t, queries, g.ID, "Liste")
		at := time.Date(2026, 6, 10, 10, 0, 0, 0, time.UTC)

		for what, entry := range map[string]NewEntry{
			"item name": {ItemName: strPtr("Linsen")},
			"list name": {ListName: strPtr("Liste")},
		} {
			entry.GroupID, entry.ListID, entry.ActorID = g.ID, l.ID, &owner
			entry.Kind, entry.CreatedAt = KindRecipeAdded, at
			if _, err := CreateIn(ctx, queries, entry); err == nil {
				t.Errorf("expected CHECK violation for recipeAdded with %s", what)
			}
		}

		// No foreign key behind the detail: the entry outlives the recipe.
		recipeID := uuid.New()
		for i, detail := range []*Detail{
			{Count: intPtr(8), RecipeID: &recipeID, RecipeName: strPtr("Linsensuppe")},
			// Not every member may read the recipe, or the actor may not.
			{Count: intPtr(3), RecipeID: &recipeID},
			{Count: intPtr(1)},
		} {
			if _, err := CreateIn(ctx, queries, NewEntry{
				GroupID: g.ID, ListID: l.ID, ActorID: &owner,
				Kind: KindRecipeAdded, Detail: detail, CreatedAt: at.Add(-time.Duration(i) * time.Minute),
			}); err != nil {
				t.Fatalf("create recipeAdded %d: %v", i, err)
			}
		}

		page, err := svc.ListForGroup(ctx, owner, g.ID, "", 10)
		if err != nil {
			t.Fatalf("ListForGroup: %v", err)
		}
		if len(page.Entries) != 3 {
			t.Fatalf("len(entries) = %d, want 3", len(page.Entries))
		}
		full, unnamed, bare := page.Entries[0], page.Entries[1], page.Entries[2]
		if full.Kind != KindRecipeAdded || full.ItemName != nil || full.ListName != nil || full.Detail == nil ||
			full.Detail.Count == nil || *full.Detail.Count != 8 ||
			full.Detail.RecipeID == nil || *full.Detail.RecipeID != recipeID ||
			full.Detail.RecipeName == nil || *full.Detail.RecipeName != "Linsensuppe" {
			t.Errorf("full entry = %+v, detail %+v", full, full.Detail)
		}
		if unnamed.Detail == nil || unnamed.Detail.RecipeID == nil || unnamed.Detail.RecipeName != nil {
			t.Errorf("unnamed entry detail = %+v, want a recipe ID and no name", unnamed.Detail)
		}
		if bare.Detail == nil || bare.Detail.RecipeID != nil || bare.Detail.RecipeName != nil {
			t.Errorf("bare entry detail = %+v, want only the count", bare.Detail)
		}
	})
}
