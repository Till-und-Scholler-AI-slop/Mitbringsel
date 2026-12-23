package recipe_test

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/recipe"
)

// The read rule at service level: the service over the real repository,
// because the rule lives in SQL and a fake would only test itself. Who may
// do what:
//
//	             | Get, GetMany | Save        | copy link | Replace, Delete
//	author       | yes          | ErrSaveOwn  | no        | yes
//	may read     | yes          | yes         | yes       | ErrForbidden
//	may not read | ErrNotFound, | ErrNotFound | no        | ErrNotFound
//	             | left out     |             |           |
//
// After Save, the recipe is in the collection exactly if the viewer may
// read it.
//
// Who may read is the matrix of TestRecipeReadable (schema_test.go).

// seqOf returns the stored server_seq, or false if the recipe is gone. Any
// other error stops the test, so a failed query never counts as a delete.
func seqOf(t *testing.T, pool *pgxpool.Pool, id uuid.UUID) (int64, bool) {
	t.Helper()
	var seq int64
	err := pool.QueryRow(context.Background(), `SELECT server_seq FROM recipes WHERE id = $1`, id).Scan(&seq)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, false
	}
	if err != nil {
		t.Fatalf("read server_seq: %v", err)
	}
	return seq, true
}

// savesOf counts the rows of recipe_saves of user for the recipe.
func savesOf(t *testing.T, pool *pgxpool.Pool, user, id uuid.UUID) int {
	t.Helper()
	var n int
	err := pool.QueryRow(context.Background(),
		`SELECT count(*) FROM recipe_saves WHERE user_id = $1 AND recipe_id = $2`, user, id).Scan(&n)
	if err != nil {
		t.Fatalf("count saves: %v", err)
	}
	return n
}

// copiedFromOf returns the stored copied_from_id, uuid.Nil for NULL.
func copiedFromOf(t *testing.T, pool *pgxpool.Pool, id uuid.UUID) uuid.UUID {
	t.Helper()
	var from *uuid.UUID
	err := pool.QueryRow(context.Background(), `SELECT copied_from_id FROM recipes WHERE id = $1`, id).Scan(&from)
	if err != nil {
		t.Fatalf("read copied_from_id: %v", err)
	}
	if from == nil {
		return uuid.Nil
	}
	return *from
}

// inCollection reports whether the recipe is in user's collection.
func inCollection(t *testing.T, svc *recipe.Service, user, id uuid.UUID) bool {
	t.Helper()
	all, err := svc.Collection(context.Background(), user)
	if err != nil {
		t.Fatalf("Collection() error = %v", err)
	}
	return slices.ContainsFunc(all, func(s recipe.Summary) bool { return s.ID == id })
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func TestService_readRule(t *testing.T) {
	pool := dbtest.NewPool(t)
	svc := recipe.NewService(recipe.NewPostgresRepository(pool), nil)
	ctx := context.Background()

	author := newUser(t, pool, "author")
	mate := newUser(t, pool, "mate")
	mateOfMate := newUser(t, pool, "mateOfMate")
	stranger := newUser(t, pool, "stranger")
	newGroup(t, pool, "WG", author, mate)
	// Shares a household with the mate only: sharing is not transitive.
	newGroup(t, pool, "Verein", mateOfMate, mate)

	nobody := byVisibility{}
	cases := []struct {
		name     string
		viewer   uuid.UUID
		isAuthor bool
		visible  byVisibility // recipe not hidden
		hidden   byVisibility // recipe hidden by the operator
	}{
		{"author", author, true, byVisibility{true, true, true}, byVisibility{true, true, true}},
		{"shares a household", mate, false, byVisibility{false, true, true}, nobody},
		{"shares a household with a mate only", mateOfMate, false, byVisibility{false, false, true}, nobody},
		{"shares no household", stranger, false, byVisibility{false, false, true}, nobody},
	}
	for _, tc := range cases {
		for _, v := range []string{"private", "households", "public"} {
			for _, hidden := range []bool{false, true} {
				readable := tc.visible.get(v)
				if hidden {
					readable = tc.hidden.get(v)
				}
				// What Replace and Delete must answer.
				var wantWrite error
				switch {
				case !readable:
					wantWrite = recipe.ErrNotFound
				case !tc.isAuthor:
					wantWrite = recipe.ErrForbidden
				}
				// What Save must answer.
				var wantSave error
				switch {
				case !readable:
					wantSave = recipe.ErrNotFound
				case tc.isAuthor:
					wantSave = recipe.ErrSaveOwn
				}
				// A copy links to the original only if the viewer may read
				// it and did not write it.
				wantLink := readable && !tc.isAuthor

				t.Run(fmt.Sprintf("%s/%s/hidden=%t", tc.name, v, hidden), func(t *testing.T) {
					// A recipe per case, because the author's Replace and
					// Delete change it. public and hidden_at come from SQL:
					// the service refuses public until the public phase.
					id := newRecipe(t, pool, author, v, hidden)
					seq, _ := seqOf(t, pool, id)

					rec, err := svc.Get(ctx, tc.viewer, id)
					switch {
					case readable && (err != nil || rec.ID != id):
						t.Errorf("Get() = %v, error %v; want the recipe", rec.ID, err)
					case !readable && !errors.Is(err, recipe.ErrNotFound):
						t.Errorf("Get() error = %v, want %v", err, recipe.ErrNotFound)
					}

					many, err := svc.GetMany(ctx, tc.viewer, []uuid.UUID{id})
					if err != nil || (len(many) == 1) != readable {
						t.Errorf("GetMany() = %d recipes, error %v; want the recipe: %t", len(many), err, readable)
					}

					err = svc.Save(ctx, tc.viewer, id)
					if !errors.Is(err, wantSave) {
						t.Errorf("Save() error = %v, want %v", err, wantSave)
					}
					if n := savesOf(t, pool, tc.viewer, id); n != boolToInt(wantSave == nil) {
						t.Errorf("Save() stored %d saves, want %d", n, boolToInt(wantSave == nil))
					}

					// After Save, every recipe the viewer may read is in their
					// collection: as their own, or as saved.
					if in := inCollection(t, svc, tc.viewer, id); in != readable {
						t.Errorf("in the collection after Save() = %t, want %t", in, readable)
					}

					cp, _, err := svc.Create(ctx, tc.viewer, recipe.NewRecipe{CopiedFromID: id, Content: minimalContent()})
					if err != nil {
						t.Fatalf("Create() of a copy error = %v", err)
					}
					if linked := copiedFromOf(t, pool, cp.ID) == id; linked != wantLink {
						t.Errorf("copy links to the original = %t, want %t", linked, wantLink)
					}
					if (cp.CopiedFrom != nil) != wantLink {
						t.Errorf("CopiedFrom of the copy = %+v, want a link: %t", cp.CopiedFrom, wantLink)
					}

					c := minimalContent()
					c.Title = "Geändert"
					_, err = svc.Replace(ctx, tc.viewer, id, seq, c)
					if !errors.Is(err, wantWrite) {
						t.Errorf("Replace() error = %v, want %v", err, wantWrite)
					}
					newSeq, _ := seqOf(t, pool, id)
					if changed := newSeq != seq; changed != (wantWrite == nil) {
						t.Errorf("Replace() changed the recipe = %t, want %t", changed, wantWrite == nil)
					}

					err = svc.Delete(ctx, tc.viewer, id)
					if !errors.Is(err, wantWrite) {
						t.Errorf("Delete() error = %v, want %v", err, wantWrite)
					}
					if _, exists := seqOf(t, pool, id); exists != (wantWrite != nil) {
						t.Errorf("recipe still exists = %t, want %t", exists, wantWrite != nil)
					}
				})
			}
		}
	}
}

// TestService_readRuleFollowsMembership: leaving and rejoining a household
// changes what the mate may do, and changes no data: a saved recipe keeps
// its row while the mate cannot read it and is back after rejoining.
func TestService_readRuleFollowsMembership(t *testing.T) {
	pool := dbtest.NewPool(t)
	svc := recipe.NewService(recipe.NewPostgresRepository(pool), nil)
	ctx := context.Background()

	author := newUser(t, pool, "author")
	mate := newUser(t, pool, "mate")
	wg := newGroup(t, pool, "WG", author, mate)
	id := newRecipe(t, pool, author, "households", false)
	seq, _ := seqOf(t, pool, id)
	if err := svc.Save(ctx, mate, id); err != nil {
		t.Fatalf("Save() error = %v", err)
	}

	steps := []struct {
		name      string
		sql       string
		wantGet   error
		wantWrite error
		wantSave  error
	}{
		{"mate leaves", `DELETE FROM group_members WHERE group_id = $1 AND user_id = $2`, recipe.ErrNotFound, recipe.ErrNotFound, recipe.ErrNotFound},
		{"mate rejoins", `INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'member')`, nil, recipe.ErrForbidden, nil},
	}
	for _, s := range steps {
		exec(t, pool, s.sql, wg, mate)
		got, err := svc.Get(ctx, mate, id)
		if !errors.Is(err, s.wantGet) {
			t.Errorf("%s: Get() error = %v, want %v", s.name, err, s.wantGet)
		}
		if err == nil && !got.Saved {
			t.Errorf("%s: Saved = false, want the old save back", s.name)
		}
		many, err := svc.GetMany(ctx, mate, []uuid.UUID{id})
		if err != nil || (len(many) == 1) != (s.wantGet == nil) {
			t.Errorf("%s: GetMany() = %d recipes, error %v", s.name, len(many), err)
		}
		if err := svc.Save(ctx, mate, id); !errors.Is(err, s.wantSave) {
			t.Errorf("%s: Save() error = %v, want %v", s.name, err, s.wantSave)
		}
		if _, err := svc.Replace(ctx, mate, id, seq, minimalContent()); !errors.Is(err, s.wantWrite) {
			t.Errorf("%s: Replace() error = %v, want %v", s.name, err, s.wantWrite)
		}
		if err := svc.Delete(ctx, mate, id); !errors.Is(err, s.wantWrite) {
			t.Errorf("%s: Delete() error = %v, want %v", s.name, err, s.wantWrite)
		}
		if got, ok := seqOf(t, pool, id); !ok || got != seq {
			t.Errorf("%s: recipe changed (seq %d, exists %t), want seq %d", s.name, got, ok, seq)
		}
		if n := savesOf(t, pool, mate, id); n != 1 {
			t.Errorf("%s: %d saves, want the one row unchanged", s.name, n)
		}
		if in := inCollection(t, svc, mate, id); in != (s.wantGet == nil) {
			t.Errorf("%s: in the collection = %t, want %t", s.name, in, s.wantGet == nil)
		}
	}

	// Unsave works also while the mate cannot read the recipe.
	exec(t, pool, steps[0].sql, wg, mate)
	if err := svc.Unsave(ctx, mate, id); err != nil {
		t.Errorf("Unsave() of an unreadable recipe error = %v, want nil", err)
	}
	if n := savesOf(t, pool, mate, id); n != 0 {
		t.Errorf("%d saves after Unsave(), want 0", n)
	}
}

// TestService_againstPostgres runs the paths of the service that depend on
// the real repository: a repeated create, the language from the profile
// and an outdated replace.
func TestService_againstPostgres(t *testing.T) {
	pool := dbtest.NewPool(t)
	svc := recipe.NewService(recipe.NewPostgresRepository(pool), nil)
	ctx := context.Background()

	author := newUser(t, pool, "author")
	other := newUser(t, pool, "other")
	exec(t, pool, `UPDATE users SET locale = 'en' WHERE id = $1`, author)

	id := uuid.Must(uuid.NewV7())
	first, created, err := svc.Create(ctx, author, recipe.NewRecipe{ID: id, Content: fullContent()})
	if err != nil || !created {
		t.Fatalf("Create() = created %t, error %v", created, err)
	}
	if first.Locale != "en" || len(first.Ingredients) != len(fullContent().Ingredients) {
		t.Errorf("Locale %q, %d ingredients; want en, %d", first.Locale, len(first.Ingredients), len(fullContent().Ingredients))
	}

	again, created, err := svc.Create(ctx, author, recipe.NewRecipe{ID: id, Content: minimalContent()})
	if err != nil || created || again.Title != first.Title || again.ServerSeq != first.ServerSeq {
		t.Errorf("repeated Create() = %q (seq %d), created %t, error %v; want the stored recipe", again.Title, again.ServerSeq, created, err)
	}
	if _, _, err := svc.Create(ctx, other, recipe.NewRecipe{ID: id, Content: minimalContent()}); !errors.Is(err, recipe.ErrIDTaken) {
		t.Errorf("Create() with another user's ID error = %v, want %v", err, recipe.ErrIDTaken)
	}

	replaced, err := svc.Replace(ctx, author, id, first.ServerSeq, minimalContent())
	if err != nil || replaced.Title != minimalContent().Title || len(replaced.Ingredients) != 0 {
		t.Fatalf("Replace() = %q with %d ingredients, error %v", replaced.Title, len(replaced.Ingredients), err)
	}
	if _, err := svc.Replace(ctx, author, id, first.ServerSeq, fullContent()); !errors.Is(err, recipe.ErrOutdated) {
		t.Errorf("Replace() from the old seq error = %v, want %v", err, recipe.ErrOutdated)
	}
	if got, err := svc.Get(ctx, author, id); err != nil || got.ServerSeq != replaced.ServerSeq || got.Title != replaced.Title {
		t.Errorf("an outdated Replace() changed the recipe: %q (seq %d), error %v", got.Title, got.ServerSeq, err)
	}
}
