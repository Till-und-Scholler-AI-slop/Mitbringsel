package item

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"tuolino/db/migrations"
	"tuolino/internal/group"
	"tuolino/internal/list"
	"tuolino/internal/platform/db/dbtest"
)

// newRawRecipe stores a minimal recipe with plain SQL: the item package does
// not depend on the recipe package.
func newRawRecipe(t *testing.T, pool *pgxpool.Pool, author uuid.UUID) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	if err := pool.QueryRow(context.Background(), `
		INSERT INTO recipes (author_id, visibility, title, servings, locale)
		VALUES ($1, 'households', 'Linsensuppe', 4, 'de') RETURNING id`, author).Scan(&id); err != nil {
		t.Fatalf("insert recipe: %v", err)
	}
	return id
}

// TestItemRecipeReference checks how items carry the recipe they came from
// (ADR 0017): every read returns it, edits leave it alone, and the item
// outlives the recipe. The reference is set with plain SQL to test the reads
// on their own; TestAddBatch_database covers writing it.
func TestItemRecipeReference(t *testing.T) {
	pool := dbtest.NewPool(t)
	ctx := context.Background()
	groupRepo := group.NewPostgresRepository(pool)
	lists := list.NewService(list.NewPostgresRepository(pool), groupRepo, nil)
	svc := NewService(NewPostgresRepository(pool), lists, nil)

	anna := newTestUser(t, pool, "anna")
	ben := newTestUser(t, pool, "ben")
	g, err := group.NewService(groupRepo, nil).Create(ctx, anna, "WG")
	if err != nil {
		t.Fatalf("create group: %v", err)
	}
	if err := groupRepo.AddMember(ctx, g.ID, ben, group.RoleMember); err != nil {
		t.Fatalf("add ben: %v", err)
	}
	l, err := lists.Create(ctx, anna, g.ID, "Supermarkt", "")
	if err != nil {
		t.Fatalf("create list: %v", err)
	}

	// newRecipeItem creates an item that came from a new recipe of author.
	newRecipeItem := func(t *testing.T, author uuid.UUID) (itemID, recipeID uuid.UUID) {
		t.Helper()
		created, err := svc.Create(ctx, anna, l.ID, NewItem{ID: newItemID(t), Name: "Linsen"}, mustHLC(t, at, 0, "anna"))
		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		if created.RecipeID != nil {
			t.Fatalf("Create() RecipeID = %v, want nil", created.RecipeID)
		}
		recipeID = newRawRecipe(t, pool, author)
		if _, err := pool.Exec(ctx, `UPDATE items SET recipe_id = $1 WHERE id = $2`, recipeID, created.ID); err != nil {
			t.Fatalf("set recipe_id: %v", err)
		}
		return created.ID, recipeID
	}
	requireRecipe := func(t *testing.T, what string, it Item, want uuid.UUID) {
		t.Helper()
		if it.RecipeID == nil || *it.RecipeID != want {
			t.Errorf("%s: RecipeID = %v, want %v", what, it.RecipeID, want)
		}
	}

	t.Run("reads return it and an edit keeps it", func(t *testing.T) {
		itemID, recipeID := newRecipeItem(t, anna)

		got, err := svc.Get(ctx, anna, itemID)
		if err != nil {
			t.Fatalf("Get() error = %v", err)
		}
		requireRecipe(t, "Get", got, recipeID)

		items, err := svc.ListForList(ctx, anna, l.ID)
		if err != nil || len(items) != 1 {
			t.Fatalf("ListForList() = %+v, %v, want one item", items, err)
		}
		requireRecipe(t, "ListForList", items[0], recipeID)

		preloaded, err := svc.ListForGroup(ctx, anna, g.ID)
		if err != nil || len(preloaded.Items) != 1 {
			t.Fatalf("ListForGroup() = %+v, %v, want one item", preloaded, err)
		}
		requireRecipe(t, "ListForGroup", preloaded.Items[0], recipeID)

		updated, err := svc.Update(ctx, anna, itemID, Change{Name: Some("Rote Linsen"), Checked: Some(true)},
			mustHLC(t, at, 1, "anna"))
		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		requireRecipe(t, "Update", updated, recipeID)

		other, err := lists.Create(ctx, anna, g.ID, "Baumarkt", "")
		if err != nil {
			t.Fatalf("create the other list: %v", err)
		}
		moved, err := svc.Update(ctx, anna, itemID, Change{ListID: Some(other.ID)}, mustHLC(t, at, 2, "anna"))
		if err != nil || moved.ListID != other.ID {
			t.Fatalf("Update() to the other list = %+v, %v", moved, err)
		}
		requireRecipe(t, "move", moved, recipeID)
	})

	t.Run("deleting the recipe keeps the item and its server_seq", func(t *testing.T) {
		itemID, recipeID := newRecipeItem(t, anna)
		before, err := svc.Get(ctx, anna, itemID)
		if err != nil {
			t.Fatalf("Get() error = %v", err)
		}

		if _, err := pool.Exec(ctx, `DELETE FROM recipes WHERE id = $1`, recipeID); err != nil {
			t.Fatalf("delete recipe: %v", err)
		}

		after, err := svc.Get(ctx, anna, itemID)
		if err != nil {
			t.Fatalf("Get() after the deletion: %v", err)
		}
		if after.RecipeID != nil {
			t.Errorf("RecipeID = %v, want nil", *after.RecipeID)
		}
		if after.ServerSeq != before.ServerSeq {
			t.Errorf("server_seq = %d, want it unchanged at %d", after.ServerSeq, before.ServerSeq)
		}
	})

	t.Run("deleting the account of the recipe's author keeps the item", func(t *testing.T) {
		itemID, _ := newRecipeItem(t, ben)

		if _, err := pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ben); err != nil {
			t.Fatalf("delete user: %v", err)
		}

		after, err := svc.Get(ctx, anna, itemID)
		if err != nil {
			t.Fatalf("Get() after the deletion: %v", err)
		}
		if after.RecipeID != nil {
			t.Errorf("RecipeID = %v, want nil", *after.RecipeID)
		}
	})
}

// TestMigration00015 goes up, down and up again over data: old rows stay as
// they are, and going down only loses what the old schema cannot hold.
func TestMigration00015(t *testing.T) {
	pool := dbtest.NewEmptyPool(t)
	ctx := context.Background()

	sqlDB := stdlib.OpenDBFromPool(pool)
	t.Cleanup(func() { _ = sqlDB.Close() })
	provider, err := goose.NewProvider(goose.DialectPostgres, sqlDB, migrations.FS)
	if err != nil {
		t.Fatalf("create migration provider: %v", err)
	}
	// Version 14 is the schema just before 00015_item_recipe.sql.
	if _, err := provider.UpTo(ctx, 14); err != nil {
		t.Fatalf("UpTo(14): %v", err)
	}

	anna := newTestUser(t, pool, "migration-anna")
	g, err := group.NewService(group.NewPostgresRepository(pool), nil).Create(ctx, anna, "WG")
	if err != nil {
		t.Fatalf("create group: %v", err)
	}
	listID, itemID := uuid.New(), uuid.New()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	exec(`INSERT INTO lists (id, group_id, name) VALUES ($1, $2, 'Supermarkt')`, listID, g.ID)
	exec(`INSERT INTO items (id, list_id, name) VALUES ($1, $2, 'Linsen')`, itemID, listID)
	// insertEntry adds an activity entry of the kind and returns the error.
	insertEntry := func(kind string, itemName, listName *string) error {
		_, err := pool.Exec(ctx, `
			INSERT INTO activity_entries (group_id, list_id, kind, item_name, list_name, created_at)
			VALUES ($1, $2, $3, $4, $5, now())`, g.ID, listID, kind, itemName, listName)
		return err
	}
	// requireRefused checks that a CHECK refuses the entry, not something else.
	requireRefused := func(what string, err error) {
		t.Helper()
		const checkViolation = "23514"
		var pgErr *pgconn.PgError
		if !errors.As(err, &pgErr) || pgErr.Code != checkViolation {
			t.Errorf("%s: error = %v, want a CHECK violation", what, err)
		}
	}
	name := "Linsen"
	if err := insertEntry("added", &name, nil); err != nil {
		t.Fatalf("insert added: %v", err)
	}
	requireRefused("recipeAdded before the migration", insertEntry("recipeAdded", nil, nil))

	if _, err := provider.UpTo(ctx, 15); err != nil {
		t.Fatalf("UpTo(15): %v", err)
	}
	var recipeID *uuid.UUID
	if err := pool.QueryRow(ctx, `SELECT recipe_id FROM items WHERE id = $1`, itemID).Scan(&recipeID); err != nil || recipeID != nil {
		t.Errorf("recipe_id of an old item = %v, %v, want NULL", recipeID, err)
	}
	exec(`UPDATE items SET recipe_id = $1 WHERE id = $2`, newRawRecipe(t, pool, anna), itemID)
	if err := insertEntry("recipeAdded", nil, nil); err != nil {
		t.Errorf("insert recipeAdded: %v", err)
	}
	if err := insertEntry("checkedRemoved", nil, nil); err != nil {
		t.Errorf("insert checkedRemoved: %v", err)
	}
	requireRefused("recipeAdded with an item name", insertEntry("recipeAdded", &name, nil))
	requireRefused("recipeAdded with a list name", insertEntry("recipeAdded", nil, &name))
	requireRefused("an unknown kind", insertEntry("recipeRemoved", nil, nil))
	requireRefused("added without an item name", insertEntry("added", nil, nil))

	if _, err := provider.DownTo(ctx, 14); err != nil {
		t.Fatalf("DownTo(14): %v", err)
	}
	var items, entries, recipeEntries int
	if err := pool.QueryRow(ctx, `
		SELECT (SELECT count(*) FROM items),
		       count(*), count(*) FILTER (WHERE kind = 'recipeAdded')
		FROM activity_entries`).Scan(&items, &entries, &recipeEntries); err != nil {
		t.Fatal(err)
	}
	if items != 1 || entries != 2 || recipeEntries != 0 {
		t.Errorf("after Down: %d items, %d entries, %d of them recipeAdded; want 1, 2 and 0", items, entries, recipeEntries)
	}
	requireRefused("recipeAdded after Down", insertEntry("recipeAdded", nil, nil))
	requireRefused("checkedRemoved with an item name after Down", insertEntry("checkedRemoved", &name, nil))

	if _, err := provider.UpTo(ctx, 15); err != nil {
		t.Fatalf("second UpTo(15): %v", err)
	}
	if err := insertEntry("recipeAdded", nil, nil); err != nil {
		t.Errorf("insert recipeAdded after the second Up: %v", err)
	}
}
