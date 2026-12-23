// Integration tests of recipe_images (migration 00017, ADR 0018) against a
// real PostgreSQL: the constraints, the cascades, and how a recipe and the
// collection carry the image. They fill the table with plain SQL; the service
// that writes it is tested in image_service_test.go.
package recipe_test

import (
	"context"
	"fmt"
	"math"
	"reflect"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/recipe"
)

// testImage is a valid image with a different value in every field, so two
// swapped columns show.
func testImage() *recipe.Image {
	return &recipe.Image{ID: uuid.New(), Width: 1600, Height: 1067, FocusX: 0.25, FocusY: 0.75, Zoom: 1.5}
}

// setImage stores img as the image of the recipe, nil to remove it, and
// returns the new seq.
func setImage(t *testing.T, pool *pgxpool.Pool, recipeID uuid.UUID, img *recipe.Image) int64 {
	t.Helper()
	// Seven nil values for an empty row. []any because each has its own type.
	values := make([]any, 7)
	if img != nil {
		values = []any{img.ID, uuid.New(), img.Width, img.Height, img.FocusX, img.FocusY, img.Zoom}
	}
	var seq int64
	err := pool.QueryRow(context.Background(), `
		INSERT INTO recipe_images (recipe_id, image_id, file_id, width, height, focus_x, focus_y, zoom)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		ON CONFLICT (recipe_id) DO UPDATE SET
			seq = nextval('change_seq'), image_id = excluded.image_id, file_id = excluded.file_id,
			width = excluded.width, height = excluded.height,
			focus_x = excluded.focus_x, focus_y = excluded.focus_y, zoom = excluded.zoom
		RETURNING seq`, append([]any{recipeID}, values...)...).Scan(&seq)
	if err != nil {
		t.Fatalf("set image: %v", err)
	}
	return seq
}

func countImages(t *testing.T, pool *pgxpool.Pool) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(context.Background(), `SELECT count(*) FROM recipe_images`).Scan(&n); err != nil {
		t.Fatalf("count images: %v", err)
	}
	return n
}

// TestRecipeImageConstraints changes one column of a valid row per case, in
// a transaction that is rolled back.
func TestRecipeImageConstraints(t *testing.T) {
	pool := dbtest.NewPool(t)
	author := newUser(t, pool, "author")
	id := newRecipe(t, pool, author, "private", false)
	setImage(t, pool, id, testImage())

	check := func(t *testing.T, column string, value any, want string) {
		t.Helper()
		// The column comes from the lists below, never from input.
		err := execRolledBack(t, pool,
			fmt.Sprintf(`UPDATE recipe_images SET %s = $1 WHERE recipe_id = $2`, column), value, id)
		if got := sqlState(t, err); got != want {
			t.Errorf("%s = %v: SQLSTATE = %q, want %q", column, value, got, want)
		}
	}

	// The limits come from the contract, so the CHECKs and api/openapi.yaml
	// cannot drift apart. step is the smallest difference that has to count.
	t.Run("the limits are the ones of the contract", func(t *testing.T) {
		for _, c := range []struct {
			column, schema, property string
			step                     float64
		}{
			{"width", "RecipeImage", "width", 1},
			{"height", "RecipeImage", "height", 1},
			{"focus_x", "RecipeImageFocus", "", 1e-9},
			{"focus_y", "RecipeImageFocus", "", 1e-9},
			{"zoom", "RecipeImageZoom", "", 1e-9},
		} {
			lowest, highest := recipe.ContractRange(t, c.schema, c.property)
			check(t, c.column, lowest, "")
			check(t, c.column, highest, "")
			check(t, c.column, lowest-c.step, checkViolation)
			check(t, c.column, highest+c.step, checkViolation)
		}
	})

	t.Run("no NaN", func(t *testing.T) {
		for _, column := range []string{"focus_x", "focus_y", "zoom"} {
			check(t, column, math.NaN(), checkViolation)
		}
	})

	t.Run("a row has all values of an image or none", func(t *testing.T) {
		for _, column := range []string{"image_id", "file_id", "width", "height", "focus_x", "focus_y", "zoom"} {
			check(t, column, nil, checkViolation)
		}
		err := execRolledBack(t, pool, `
			UPDATE recipe_images SET image_id = NULL, file_id = NULL, width = NULL, height = NULL,
				focus_x = NULL, focus_y = NULL, zoom = NULL
			WHERE recipe_id = $1`, id)
		if err != nil {
			t.Errorf("emptying the row: %v", err)
		}
	})

	// 0 means "never had an image" in the API, so no row may have it.
	t.Run("seq is above 0", func(t *testing.T) {
		check(t, "seq", 0, checkViolation)
		check(t, "seq", nil, notNullViolation)
	})

	t.Run("one image per recipe, a file belongs to one recipe", func(t *testing.T) {
		if got := sqlState(t, execRolledBack(t, pool,
			`INSERT INTO recipe_images (recipe_id) VALUES ($1)`, id)); got != uniqueViolation {
			t.Errorf("second row: SQLSTATE = %q, want %q", got, uniqueViolation)
		}
		other := newRecipe(t, pool, author, "private", false)
		copyRow := `
			INSERT INTO recipe_images (recipe_id, image_id, file_id, width, height, focus_x, focus_y, zoom)
			SELECT $1, image_id, %s, width, height, focus_x, focus_y, zoom FROM recipe_images WHERE recipe_id = $2`
		if got := sqlState(t, execRolledBack(t, pool, fmt.Sprintf(copyRow, "file_id"), other, id)); got != uniqueViolation {
			t.Errorf("same file: SQLSTATE = %q, want %q", got, uniqueViolation)
		}
		// The client picks image_id, so another recipe may have the same.
		if err := execRolledBack(t, pool, fmt.Sprintf(copyRow, "gen_random_uuid()"), other, id); err != nil {
			t.Errorf("same image_id on another recipe: %v", err)
		}
	})
}

func TestRecipeImageCascades(t *testing.T) {
	pool := dbtest.NewPool(t)
	author := newUser(t, pool, "author")
	first := newRecipe(t, pool, author, "private", false)
	second := newRecipe(t, pool, author, "private", false)
	setImage(t, pool, first, testImage())
	setImage(t, pool, second, testImage())

	exec(t, pool, `DELETE FROM recipes WHERE id = $1`, first)
	if n := countImages(t, pool); n != 1 {
		t.Errorf("images after deleting one recipe = %d, want 1", n)
	}
	exec(t, pool, `DELETE FROM users WHERE id = $1`, author)
	if n := countImages(t, pool); n != 0 {
		t.Errorf("images after deleting the account = %d, want 0", n)
	}
}

// TestPostgresRepository_image follows one recipe through its life with an
// image: every way of reading it gives the same answer.
func TestPostgresRepository_image(t *testing.T) {
	pool := dbtest.NewPool(t)
	repo := recipe.NewPostgresRepository(pool)
	ctx := context.Background()

	author := newUser(t, pool, "author")
	mate := newUser(t, pool, "mate")
	newGroup(t, pool, "WG", author, mate)
	id, other := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	insert(t, repo, id, author, fullContent())
	insert(t, repo, other, author, fullContent())
	before := get(t, repo, author, id)
	otherImage := testImage()
	otherSeq := setImage(t, pool, other, otherImage)

	// requireImage reads the recipe on its own, together with another one
	// and in the collection, as its author and as a household mate.
	requireImage := func(t *testing.T, want *recipe.Image, wantSeq int64) {
		t.Helper()
		check := func(how string, got *recipe.Image, gotSeq int64, want *recipe.Image, wantSeq int64) {
			t.Helper()
			if !reflect.DeepEqual(got, want) || gotSeq != wantSeq {
				t.Errorf("%s: Image %+v, ImageSeq %d; want %+v, %d", how, got, gotSeq, want, wantSeq)
			}
		}
		for name, viewer := range map[string]uuid.UUID{"author": author, "mate": mate} {
			rec := get(t, repo, viewer, id)
			check(name+", GetReadable", rec.Image, rec.ImageSeq, want, wantSeq)
			// Only the image changed: the text keeps its version.
			if rec.ServerSeq != before.ServerSeq || !rec.UpdatedAt.Equal(before.UpdatedAt) {
				t.Errorf("%s: ServerSeq %d, UpdatedAt %v; want %d, %v",
					name, rec.ServerSeq, rec.UpdatedAt, before.ServerSeq, before.UpdatedAt)
			}

			many, err := repo.GetManyReadable(ctx, viewer, []uuid.UUID{id, other})
			if err != nil || len(many) != 2 {
				t.Fatalf("GetManyReadable() = %d recipes, %v; want 2", len(many), err)
			}
			all, err := repo.Collection(ctx, viewer)
			if err != nil || len(all) != 2 {
				t.Fatalf("Collection() = %d entries, %v; want 2", len(all), err)
			}
			// Each recipe has its own image, not the one of its neighbour.
			for _, r := range many {
				if r.ID == id {
					check(name+", GetManyReadable", r.Image, r.ImageSeq, want, wantSeq)
				} else {
					check(name+", GetManyReadable, other", r.Image, r.ImageSeq, otherImage, otherSeq)
				}
			}
			for _, s := range all {
				if s.ID == id {
					check(name+", Collection", s.Image, s.ImageSeq, want, wantSeq)
				} else {
					check(name+", Collection, other", s.Image, s.ImageSeq, otherImage, otherSeq)
				}
			}
		}
	}

	t.Run("never had an image: nil and 0", func(t *testing.T) {
		requireImage(t, nil, 0)
	})

	img := testImage()
	seq := setImage(t, pool, id, img)
	t.Run("with an image", func(t *testing.T) {
		// change_seq is one counter for everything, so the image is newer.
		if seq <= before.ServerSeq {
			t.Errorf("seq = %d, want above the recipe's server_seq %d", seq, before.ServerSeq)
		}
		requireImage(t, img, seq)
	})

	removed := setImage(t, pool, id, nil)
	t.Run("removed: nil, but with a newer number", func(t *testing.T) {
		if removed <= seq {
			t.Errorf("seq = %d, want above %d", removed, seq)
		}
		requireImage(t, nil, removed)
	})

	t.Run("replacing the text leaves the image", func(t *testing.T) {
		img := testImage()
		seq := setImage(t, pool, id, img)
		c := fullContent()
		c.Title = "Neuer Titel"
		if ok, err := repo.UpdateIfCurrent(ctx, id, author, before.ServerSeq, c); err != nil || !ok {
			t.Fatalf("UpdateIfCurrent() = %t, %v; want true", ok, err)
		}
		rec := get(t, repo, author, id)
		if !reflect.DeepEqual(rec.Image, img) || rec.ImageSeq != seq {
			t.Errorf("Image %+v, ImageSeq %d; want %+v, %d", rec.Image, rec.ImageSeq, img, seq)
		}
	})
}

// TestPostgresRepository_imageOfUnreadable: an image opens no way around the
// read rule, and a copy does not show the image of its original.
func TestPostgresRepository_imageOfUnreadable(t *testing.T) {
	pool := dbtest.NewPool(t)
	repo := recipe.NewPostgresRepository(pool)
	ctx := context.Background()

	author := newUser(t, pool, "author")
	mate := newUser(t, pool, "mate")
	stranger := newUser(t, pool, "stranger")
	newGroup(t, pool, "WG", author, mate)
	private := newRecipe(t, pool, author, "private", false)
	hidden := newRecipe(t, pool, author, "households", true)
	shared := newRecipe(t, pool, author, "households", false)
	for _, id := range []uuid.UUID{private, hidden, shared} {
		setImage(t, pool, id, testImage())
	}

	for _, tc := range []struct {
		name   string
		viewer uuid.UUID
		want   int
	}{{"author", author, 3}, {"mate", mate, 1}, {"stranger", stranger, 0}} {
		many, err := repo.GetManyReadable(ctx, tc.viewer, []uuid.UUID{private, hidden, shared})
		if err != nil || len(many) != tc.want {
			t.Errorf("%s: GetManyReadable() = %d recipes, %v; want %d", tc.name, len(many), err, tc.want)
		}
		all, err := repo.Collection(ctx, tc.viewer)
		if err != nil || len(all) != tc.want {
			t.Errorf("%s: Collection() = %d entries, %v; want %d", tc.name, len(all), err, tc.want)
		}
	}

	cp := uuid.Must(uuid.NewV7())
	if err := repo.Insert(ctx, cp, mate, shared, minimalContent()); err != nil {
		t.Fatalf("Insert() of a copy: %v", err)
	}
	if rec := get(t, repo, mate, cp); rec.CopiedFrom == nil || rec.Image != nil || rec.ImageSeq != 0 {
		t.Errorf("copy: CopiedFrom %+v, Image %+v, ImageSeq %d; want a link, no image and 0",
			rec.CopiedFrom, rec.Image, rec.ImageSeq)
	}
}
