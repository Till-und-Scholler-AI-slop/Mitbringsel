// Integration tests of migration 00014 against a real PostgreSQL: the read
// rule recipe_readable, the constraints and the cascades. They use plain SQL,
// so they check the schema alone, without the queries and the service.
package recipe_test

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/platform/db/sqlcgen"
	"tuolino/internal/recipe"
)

// SQLSTATE codes the constraints raise (PostgreSQL appendix A).
const (
	notNullViolation = "23502"
	uniqueViolation  = "23505"
	checkViolation   = "23514"
)

func newUser(t *testing.T, pool *pgxpool.Pool, name string) uuid.UUID {
	t.Helper()
	u, err := sqlcgen.New(pool).UpsertUserByGoogleSub(context.Background(), sqlcgen.UpsertUserByGoogleSubParams{
		GoogleSub:   "recipe-test-" + name,
		Email:       name + "@example.com",
		DisplayName: name,
		NameGiven:   true,
	})
	if err != nil {
		t.Fatalf("create user %s: %v", name, err)
	}
	return u.ID
}

// newGroup creates a household; the first member becomes its owner.
func newGroup(t *testing.T, pool *pgxpool.Pool, name string, members ...uuid.UUID) uuid.UUID {
	t.Helper()
	ctx := context.Background()
	var id uuid.UUID
	if err := pool.QueryRow(ctx, `INSERT INTO groups (name, created_by) VALUES ($1, $2) RETURNING id`,
		name, members[0]).Scan(&id); err != nil {
		t.Fatalf("create group %s: %v", name, err)
	}
	for i, m := range members {
		role := "member"
		if i == 0 {
			role = "owner"
		}
		addMember(t, pool, id, m, role)
	}
	return id
}

func addMember(t *testing.T, pool *pgxpool.Pool, groupID, userID uuid.UUID, role string) {
	t.Helper()
	if _, err := pool.Exec(context.Background(),
		`INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, $3)`, groupID, userID, role); err != nil {
		t.Fatalf("add member: %v", err)
	}
}

// newRecipe inserts a minimal valid recipe and returns its ID.
func newRecipe(t *testing.T, pool *pgxpool.Pool, author uuid.UUID, visibility string, hidden bool) uuid.UUID {
	t.Helper()
	var hiddenAt *time.Time
	if hidden {
		now := time.Now()
		hiddenAt = &now
	}
	var id uuid.UUID
	err := pool.QueryRow(context.Background(), `
		INSERT INTO recipes (author_id, visibility, title, servings, locale, hidden_at)
		VALUES ($1, $2, 'Linsensuppe', 4, 'de', $3) RETURNING id`,
		author, visibility, hiddenAt).Scan(&id)
	if err != nil {
		t.Fatalf("insert recipe (%s, hidden=%t): %v", visibility, hidden, err)
	}
	return id
}

func readable(t *testing.T, pool *pgxpool.Pool, recipeID, viewer uuid.UUID) bool {
	t.Helper()
	var ok bool
	err := pool.QueryRow(context.Background(), `
		SELECT recipe_readable(author_id, visibility, hidden_at, $2) FROM recipes WHERE id = $1`,
		recipeID, viewer).Scan(&ok)
	if err != nil {
		t.Fatalf("recipe_readable: %v", err)
	}
	return ok
}

// sqlState returns the SQLSTATE of a PostgreSQL error, "" for nil.
func sqlState(t *testing.T, err error) string {
	t.Helper()
	if err == nil {
		return ""
	}
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) {
		t.Fatalf("not a PostgreSQL error: %v", err)
	}
	return pgErr.Code
}

// byVisibility holds one expected answer per visibility.
type byVisibility struct{ private, households, public bool }

func (b byVisibility) get(visibility string) bool {
	switch visibility {
	case "private":
		return b.private
	case "households":
		return b.households
	default:
		return b.public
	}
}

func TestRecipeReadable(t *testing.T) {
	pool := dbtest.NewPool(t)

	author := newUser(t, pool, "author")
	mate := newUser(t, pool, "mate")
	familyMate := newUser(t, pool, "familyMate")
	mateOfMate := newUser(t, pool, "mateOfMate")
	loner := newUser(t, pool, "loner")
	newGroup(t, pool, "WG", author, mate)
	// A second household: "households" means all of them.
	newGroup(t, pool, "Familie", familyMate, author)
	// Shares a household with a mate, but none with the author: sharing
	// is not transitive.
	newGroup(t, pool, "Verein", mateOfMate, mate)

	visibilities := []string{"private", "households", "public"}
	recipes := map[string]map[bool]uuid.UUID{}
	for _, v := range visibilities {
		recipes[v] = map[bool]uuid.UUID{
			false: newRecipe(t, pool, author, v, false),
			true:  newRecipe(t, pool, author, v, true),
		}
	}

	nobody := byVisibility{}
	cases := []struct {
		name    string
		viewer  uuid.UUID
		visible byVisibility // recipe not hidden
		hidden  byVisibility // recipe hidden by the operator
	}{
		{"author", author, byVisibility{true, true, true}, byVisibility{true, true, true}},
		{"shares a household", mate, byVisibility{false, true, true}, nobody},
		{"shares the second household", familyMate, byVisibility{false, true, true}, nobody},
		{"shares a household with a mate only", mateOfMate, byVisibility{false, false, true}, nobody},
		{"shares no household", loner, byVisibility{false, false, true}, nobody},
		{"unknown user", uuid.New(), byVisibility{false, false, true}, nobody},
	}
	for _, tc := range cases {
		for _, v := range visibilities {
			for _, hidden := range []bool{false, true} {
				want := tc.visible.get(v)
				if hidden {
					want = tc.hidden.get(v)
				}
				t.Run(fmt.Sprintf("%s/%s/hidden=%t", tc.name, v, hidden), func(t *testing.T) {
					if got := readable(t, pool, recipes[v][hidden], tc.viewer); got != want {
						t.Errorf("recipe_readable = %t, want %t", got, want)
					}
				})
			}
		}
	}
}

// TestRecipeReadable_followsMembership: leaving, rejoining or deleting a
// household changes who reads a recipe without touching the recipe or the
// saves.
func TestRecipeReadable_followsMembership(t *testing.T) {
	pool := dbtest.NewPool(t)
	ctx := context.Background()

	author := newUser(t, pool, "author")
	mate := newUser(t, pool, "mate")
	wg := newGroup(t, pool, "WG", author, mate)
	recipe := newRecipe(t, pool, author, "households", false)
	if _, err := pool.Exec(ctx, `INSERT INTO recipe_saves (user_id, recipe_id) VALUES ($1, $2)`, mate, recipe); err != nil {
		t.Fatalf("save recipe: %v", err)
	}

	type snapshot struct {
		seq     int64
		updated time.Time
		saves   int
	}
	snap := func() snapshot {
		t.Helper()
		var s snapshot
		err := pool.QueryRow(ctx, `
			SELECT server_seq, updated_at, (SELECT count(*) FROM recipe_saves WHERE recipe_id = $1)
			FROM recipes WHERE id = $1`, recipe).Scan(&s.seq, &s.updated, &s.saves)
		if err != nil {
			t.Fatalf("read recipe: %v", err)
		}
		return s
	}
	before := snap()

	steps := []struct {
		name string
		sql  string
		args []any
		want bool
	}{
		{"mate leaves", `DELETE FROM group_members WHERE group_id = $1 AND user_id = $2`, []any{wg, mate}, false},
		{"mate rejoins", `INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'member')`, []any{wg, mate}, true},
		{"household deleted", `DELETE FROM groups WHERE id = $1`, []any{wg}, false},
	}
	for _, s := range steps {
		if _, err := pool.Exec(ctx, s.sql, s.args...); err != nil {
			t.Fatalf("%s: %v", s.name, err)
		}
		if got := readable(t, pool, recipe, mate); got != s.want {
			t.Errorf("%s: readable for mate = %t, want %t", s.name, got, s.want)
		}
		if got := snap(); got.seq != before.seq || !got.updated.Equal(before.updated) || got.saves != before.saves {
			t.Errorf("%s: recipe or saves changed: %+v, want %+v", s.name, got, before)
		}
		if !readable(t, pool, recipe, author) {
			t.Errorf("%s: author can no longer read their recipe", s.name)
		}
	}
}

// TestRecipeConstraints changes one column of a valid row per case, inside a
// transaction that is rolled back, so the cases do not affect each other.
func TestRecipeConstraints(t *testing.T) {
	pool := dbtest.NewPool(t)
	ctx := context.Background()

	author := newUser(t, pool, "author")
	recipe := newRecipe(t, pool, author, "private", false)
	// Unit and quantity set, so that quantity = NULL breaks the pair rule.
	if _, err := pool.Exec(ctx, `
		INSERT INTO recipe_ingredients (recipe_id, position, name, quantity, unit)
		VALUES ($1, 0, 'Linsen', 250, 'g')`, recipe); err != nil {
		t.Fatalf("insert ingredient: %v", err)
	}

	steps := func(n int) []string {
		s := make([]string, n)
		for i := range s {
			s[i] = "Rühren."
		}
		return s
	}

	cases := []struct {
		table  string
		column string
		value  any
		want   string // SQLSTATE, "" = accepted
	}{
		{"recipes", "visibility", "friends", checkViolation},
		{"recipes", "visibility", nil, notNullViolation},
		{"recipes", "title", "", checkViolation},
		{"recipes", "title", strings.Repeat("ä", 100), ""},
		{"recipes", "title", strings.Repeat("ä", 101), checkViolation},
		{"recipes", "description", "", checkViolation},
		{"recipes", "description", strings.Repeat("x", 1000), ""},
		{"recipes", "description", strings.Repeat("x", 1001), checkViolation},
		{"recipes", "servings", 0, checkViolation},
		{"recipes", "servings", 100, ""},
		{"recipes", "servings", 101, checkViolation},
		{"recipes", "duration_minutes", 0, checkViolation},
		{"recipes", "duration_minutes", 1440, ""},
		{"recipes", "duration_minutes", 1441, checkViolation},
		{"recipes", "source_url", "", checkViolation},
		{"recipes", "source_url", strings.Repeat("x", 2000), ""},
		{"recipes", "source_url", strings.Repeat("x", 2001), checkViolation},
		{"recipes", "steps", steps(50), ""},
		{"recipes", "steps", steps(51), checkViolation},
		{"recipes", "steps", nil, notNullViolation},
		{"recipes", "steps", []*string{ptr("Rühren."), nil}, checkViolation},
		{"recipes", "course", "brunch", checkViolation},
		{"recipes", "diets", []string{"vegan", "vegetarian", "glutenFree", "lactoseFree"}, ""},
		{"recipes", "diets", []string{"vegan", "keto"}, checkViolation},
		{"recipes", "diets", []*string{nil}, checkViolation},
		{"recipes", "difficulty", "hard", checkViolation},
		{"recipes", "seasons", []string{"spring", "summer", "autumn", "winter"}, ""},
		{"recipes", "seasons", []string{"fall"}, checkViolation},
		{"recipes", "cuisine", "french", checkViolation},
		{"recipes", "locale", "fr", checkViolation},
		{"recipe_ingredients", "position", 99, ""},
		{"recipe_ingredients", "position", 100, checkViolation},
		{"recipe_ingredients", "position", -1, checkViolation},
		{"recipe_ingredients", "name", "", checkViolation},
		{"recipe_ingredients", "name", strings.Repeat("x", 101), checkViolation},
		{"recipe_ingredients", "quantity", 0, checkViolation},
		{"recipe_ingredients", "quantity", nil, checkViolation}, // unit "g" needs a quantity
		{"recipe_ingredients", "unit", "cup", checkViolation},
		{"recipe_ingredients", "unit", nil, ""},
		{"recipe_ingredients", "note", "", checkViolation},
		{"recipe_ingredients", "note", strings.Repeat("x", 201), checkViolation},
		{"recipe_ingredients", "section", "", checkViolation},
		{"recipe_ingredients", "section", strings.Repeat("x", 50), ""},
		{"recipe_ingredients", "section", strings.Repeat("x", 51), checkViolation},
		{"recipe_ingredients", "step_no", 0, checkViolation},
		{"recipe_ingredients", "step_no", 50, ""},
		{"recipe_ingredients", "step_no", 51, checkViolation},
		{"recipe_ingredients", "optional", nil, notNullViolation},
	}
	for _, tc := range cases {
		t.Run(fmt.Sprintf("%s.%s=%v", tc.table, tc.column, shorten(tc.value)), func(t *testing.T) {
			// Table and column come from the list above, never from input.
			sql := fmt.Sprintf(`UPDATE %s SET %s = $1 WHERE %s = $2`, tc.table, tc.column,
				map[string]string{"recipes": "id", "recipe_ingredients": "recipe_id"}[tc.table])
			if got := sqlState(t, execRolledBack(t, pool, sql, tc.value, recipe)); got != tc.want {
				t.Errorf("SQLSTATE = %q, want %q", got, tc.want)
			}
		})
	}

	t.Run("duplicate ingredient position", func(t *testing.T) {
		err := execRolledBack(t, pool, `INSERT INTO recipe_ingredients (recipe_id, position, name) VALUES ($1, 0, 'Salz')`, recipe)
		if got := sqlState(t, err); got != uniqueViolation {
			t.Errorf("SQLSTATE = %q, want %q", got, uniqueViolation)
		}
	})

	t.Run("duplicate save", func(t *testing.T) {
		reader := newUser(t, pool, "reader")
		save := `INSERT INTO recipe_saves (user_id, recipe_id) VALUES ($1, $2)`
		if _, err := pool.Exec(ctx, save, reader, recipe); err != nil {
			t.Fatalf("first save: %v", err)
		}
		if got := sqlState(t, execRolledBack(t, pool, save, reader, recipe)); got != uniqueViolation {
			t.Errorf("SQLSTATE = %q, want %q", got, uniqueViolation)
		}
	})

	t.Run("defaults", func(t *testing.T) {
		var steps, diets, seasons []string
		var optional bool
		err := pool.QueryRow(ctx, `
			SELECT r.steps, r.diets, r.seasons, i.optional
			FROM recipes r JOIN recipe_ingredients i ON i.recipe_id = r.id
			WHERE r.id = $1`, recipe).Scan(&steps, &diets, &seasons, &optional)
		if err != nil {
			t.Fatalf("read defaults: %v", err)
		}
		if len(steps) != 0 || len(diets) != 0 || len(seasons) != 0 || optional {
			t.Errorf("defaults = steps %v, diets %v, seasons %v, optional %t; want empty and false",
				steps, diets, seasons, optional)
		}
	})

	// server_seq comes from change_seq, the one counter of lists, items and
	// recipes: a list, a recipe and another list created in this order get
	// rising values.
	t.Run("server_seq shares the counter of lists", func(t *testing.T) {
		group := newGroup(t, pool, "WG", author)
		newList := func() int64 {
			t.Helper()
			var seq int64
			if err := pool.QueryRow(ctx, `INSERT INTO lists (group_id, name) VALUES ($1, 'Einkauf') RETURNING server_seq`,
				group).Scan(&seq); err != nil {
				t.Fatalf("insert list: %v", err)
			}
			return seq
		}
		first := newList()
		var middle int64
		if err := pool.QueryRow(ctx, `SELECT server_seq FROM recipes WHERE id = $1`,
			newRecipe(t, pool, author, "private", false)).Scan(&middle); err != nil {
			t.Fatalf("read server_seq: %v", err)
		}
		last := newList()
		if first >= middle || middle >= last {
			t.Errorf("server_seq of list, recipe, list = %d, %d, %d; want rising", first, middle, last)
		}
	})
}

// TestRecipeReadable_nullInputs: NULL in any input gives false, never NULL,
// so a LEFT JOIN on a missing recipe can read the answer into a Go bool.
func TestRecipeReadable_nullInputs(t *testing.T) {
	pool := dbtest.NewPool(t)
	ctx := context.Background()
	author := newUser(t, pool, "author")

	cases := []struct {
		name string
		sql  string
		args []any
	}{
		{"missing recipe", `SELECT recipe_readable(NULL, NULL, NULL, $1)`, []any{author}},
		{"no viewer, private", `SELECT recipe_readable($1, 'private', NULL, NULL)`, []any{author}},
		{"no viewer, households", `SELECT recipe_readable($1, 'households', NULL, NULL)`, []any{author}},
		{"no visibility", `SELECT recipe_readable($1, NULL, NULL, $2)`, []any{author, uuid.New()}},
		{"LEFT JOIN on a deleted original", `
			SELECT recipe_readable(o.author_id, o.visibility, o.hidden_at, $1)
			FROM (SELECT NULL::uuid AS copied_from_id) c
			LEFT JOIN recipes o ON o.id = c.copied_from_id`, []any{author}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// A plain bool fails to scan NULL, so this also checks "never NULL".
			var ok bool
			if err := pool.QueryRow(ctx, tc.sql, tc.args...).Scan(&ok); err != nil {
				t.Fatalf("recipe_readable: %v", err)
			}
			if ok {
				t.Error("recipe_readable = true, want false")
			}
		})
	}
}

// contractColumns names, per column with a fixed value set, the enum
// schema of api/openapi.yaml whose values it stores.
var contractColumns = []struct{ table, column, schema string }{
	{"recipes", "visibility", "RecipeVisibility"},
	{"recipes", "course", "RecipeCourse"},
	{"recipes", "difficulty", "RecipeDifficulty"},
	{"recipes", "cuisine", "RecipeCuisine"},
	{"recipes", "diets", "RecipeDiet"},
	{"recipes", "seasons", "RecipeSeason"},
	{"recipes", "locale", "Locale"},
	{"recipe_ingredients", "unit", "IngredientUnit"},
}

// TestRecipeContractValues compares the enums of api/openapi.yaml with the
// CHECKs of the database in both directions: every value of the contract
// can be stored, and every value a CHECK allows is in the contract. So a
// value added on only one side fails here, and so does a new column with a
// fixed value set that contractColumns does not name.
func TestRecipeContractValues(t *testing.T) {
	pool := dbtest.NewPool(t)
	author := newUser(t, pool, "author")
	recipeID := newRecipe(t, pool, author, "private", false)
	if _, err := pool.Exec(context.Background(), `
		INSERT INTO recipe_ingredients (recipe_id, position, name, quantity) VALUES ($1, 0, 'Mehl', 1)`, recipeID); err != nil {
		t.Fatalf("insert ingredient: %v", err)
	}

	t.Run("every contract value can be stored", func(t *testing.T) {
		for _, c := range contractColumns {
			key := map[string]string{"recipes": "id", "recipe_ingredients": "recipe_id"}[c.table]
			for _, v := range recipe.ContractEnum(t, c.schema) {
				t.Run(fmt.Sprintf("%s.%s=%s", c.table, c.column, v), func(t *testing.T) {
					var arg any = v
					if c.column == "diets" || c.column == "seasons" {
						arg = []string{v}
					}
					sql := fmt.Sprintf(`UPDATE %s SET %s = $1 WHERE %s = $2`, c.table, c.column, key)
					if err := execRolledBack(t, pool, sql, arg, recipeID); err != nil {
						t.Errorf("database rejects %q: %v", v, err)
					}
				})
			}
		}
	})

	t.Run("every CHECK value is in the contract", func(t *testing.T) {
		checks := checkValues(t, pool, "recipes", "recipe_ingredients")
		for _, c := range contractColumns {
			col := c.table + "." + c.column
			allowed, ok := checks[col]
			if !ok {
				t.Errorf("no CHECK with values on %s", col)
				continue
			}
			delete(checks, col)
			contract := recipe.ContractEnum(t, c.schema)
			for _, v := range allowed {
				if !slices.Contains(contract, v) {
					t.Errorf("%s allows %q, the contract (%s) does not", col, v, c.schema)
				}
			}
		}
		for col, values := range checks {
			t.Errorf("%s has a CHECK with values %v but no contract enum in contractColumns", col, values)
		}
	})
}

// arrayLiteral matches an ARRAY[...] in a constraint definition. PostgreSQL
// writes "IN (...)" back as "= ANY (ARRAY[...])" and keeps "<@ ARRAY[...]",
// so every value set of a CHECK sits in one, such as
// "CHECK ((visibility = ANY (ARRAY['private'::text, ...])))".
var arrayLiteral = regexp.MustCompile(`ARRAY\[([^\]]*)\]`)

// quotedLiteral matches a string literal, such as 'private'.
var quotedLiteral = regexp.MustCompile(`'([^']*)'`)

// checkValues returns, per "table.column", the string literals inside the
// ARRAY[...] of the CHECKs on that column alone, read back from the database
// with pg_get_constraintdef. CHECKs without an array (lengths, ranges, a
// literal compared on its own like "title <> ' '") are left out, as are
// CHECKs over several columns.
func checkValues(t *testing.T, pool *pgxpool.Pool, tables ...string) map[string][]string {
	t.Helper()
	rows, err := pool.Query(context.Background(), `
		SELECT c.conrelid::regclass::text, a.attname, pg_get_constraintdef(c.oid)
		FROM pg_constraint c
		JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
		WHERE c.contype = 'c'
		  AND cardinality(c.conkey) = 1
		  AND c.conrelid::regclass::text = ANY($1)`, tables)
	if err != nil {
		t.Fatalf("read CHECKs: %v", err)
	}
	out := map[string][]string{}
	for rows.Next() {
		var table, column, def string
		if err := rows.Scan(&table, &column, &def); err != nil {
			t.Fatalf("scan CHECK: %v", err)
		}
		for _, arr := range arrayLiteral.FindAllStringSubmatch(def, -1) {
			for _, m := range quotedLiteral.FindAllStringSubmatch(arr[1], -1) {
				key := table + "." + column
				out[key] = append(out[key], m[1])
			}
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read CHECKs: %v", err)
	}
	return out
}

func TestRecipeCascades(t *testing.T) {
	pool := dbtest.NewPool(t)
	ctx := context.Background()

	author := newUser(t, pool, "author")
	other := newUser(t, pool, "other")
	original := newRecipe(t, pool, author, "households", false)
	if _, err := pool.Exec(ctx, `INSERT INTO recipe_ingredients (recipe_id, position, name) VALUES ($1, 0, 'Linsen')`, original); err != nil {
		t.Fatalf("insert ingredient: %v", err)
	}
	var copied uuid.UUID
	if err := pool.QueryRow(ctx, `
		INSERT INTO recipes (author_id, visibility, title, servings, locale, copied_from_id)
		VALUES ($1, 'private', 'Meine Linsensuppe', 2, 'en', $2) RETURNING id`, other, original).Scan(&copied); err != nil {
		t.Fatalf("insert copy: %v", err)
	}
	ownRecipe := newRecipe(t, pool, other, "private", false)
	for _, s := range []struct{ user, recipe uuid.UUID }{{other, original}, {author, copied}, {author, ownRecipe}} {
		if _, err := pool.Exec(ctx, `INSERT INTO recipe_saves (user_id, recipe_id) VALUES ($1, $2)`, s.user, s.recipe); err != nil {
			t.Fatalf("insert save: %v", err)
		}
	}

	count := func(sql string, args ...any) int {
		t.Helper()
		var n int
		if err := pool.QueryRow(ctx, sql, args...).Scan(&n); err != nil {
			t.Fatalf("count: %v", err)
		}
		return n
	}

	t.Run("deleting a recipe removes its saves, not other recipes' saves", func(t *testing.T) {
		if _, err := pool.Exec(ctx, `DELETE FROM recipes WHERE id = $1`, ownRecipe); err != nil {
			t.Fatalf("delete recipe: %v", err)
		}
		if n := count(`SELECT count(*) FROM recipe_saves WHERE recipe_id = $1`, ownRecipe); n != 0 {
			t.Errorf("saves of the deleted recipe = %d, want 0", n)
		}
		if n := count(`SELECT count(*) FROM recipe_saves`); n != 2 {
			t.Errorf("saves left = %d, want 2", n)
		}
	})

	t.Run("deleting the original keeps the copy and clears its pointer", func(t *testing.T) {
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatalf("begin: %v", err)
		}
		// Rolled back, so the next subtest still finds the original.
		defer func() { _ = tx.Rollback(ctx) }()
		if _, err := tx.Exec(ctx, `DELETE FROM recipes WHERE id = $1`, original); err != nil {
			t.Fatalf("delete original: %v", err)
		}
		var from *uuid.UUID
		if err := tx.QueryRow(ctx, `SELECT copied_from_id FROM recipes WHERE id = $1`, copied).Scan(&from); err != nil {
			t.Fatalf("the copy is gone: %v", err)
		}
		if from != nil {
			t.Errorf("copied_from_id = %v, want NULL", *from)
		}
	})

	t.Run("deleting the author's account", func(t *testing.T) {
		if _, err := pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, author); err != nil {
			t.Fatalf("delete user: %v", err)
		}
		if n := count(`SELECT count(*) FROM recipes WHERE author_id = $1`, author); n != 0 {
			t.Errorf("recipes of the deleted user = %d, want 0", n)
		}
		if n := count(`SELECT count(*) FROM recipe_ingredients WHERE recipe_id = $1`, original); n != 0 {
			t.Errorf("ingredients of the deleted recipe = %d, want 0", n)
		}
		// Both the user's own saves and other people's saves of their recipes.
		if n := count(`SELECT count(*) FROM recipe_saves`); n != 0 {
			t.Errorf("saves left = %d, want 0", n)
		}
		var from *uuid.UUID
		if err := pool.QueryRow(ctx, `SELECT copied_from_id FROM recipes WHERE id = $1`, copied).Scan(&from); err != nil {
			t.Fatalf("the copy of another user is gone: %v", err)
		}
		if from != nil {
			t.Errorf("copied_from_id = %v, want NULL", *from)
		}
	})
}

// execRolledBack runs one statement in a transaction that is always rolled
// back and returns its error.
func execRolledBack(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) error {
	t.Helper()
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer func(tx pgx.Tx) { _ = tx.Rollback(ctx) }(tx)
	_, err = tx.Exec(ctx, sql, args...)
	return err
}

func ptr(s string) *string { return &s }

// shorten keeps subtest names readable for long values.
func shorten(v any) string {
	s := fmt.Sprint(v)
	if len(s) > 12 {
		return fmt.Sprintf("%.12s…(%d)", s, len(s))
	}
	return s
}
