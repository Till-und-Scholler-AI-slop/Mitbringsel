// Integration tests of copying a recipe with its image (#285, step 8), with a
// real PostgreSQL and a real folder: who gets the image is decided in SQL,
// and that it survives the original depends on the files.
package recipe_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"math"
	"os"
	"path/filepath"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/recipe"
)

// copyFixture is a recipe with an image, and mate, who may read it.
type copyFixture struct {
	imageFixture
	recipes      *recipe.Service
	author, mate uuid.UUID
	original     uuid.UUID
	image        recipe.NewImage
	// first is the state after the upload.
	first recipe.ImageState
}

// newCopyFixture has a folder of its own; several can share a database.
func newCopyFixture(t *testing.T, pool *pgxpool.Pool) copyFixture {
	t.Helper()
	f := copyFixture{imageFixture: imageFixture{
		pool: pool, path: t.TempDir(),
		large: recipe.SampleJPEG(t, 120, 80), preview: recipe.SampleJPEG(t, 64, 43),
	}}
	f.svc = f.images(t, pool, 0)
	f.recipes = recipe.NewService(recipe.NewPostgresRepository(pool), f.svc)
	f.author = newUser(t, pool, "author-"+uuid.NewString())
	f.mate = newUser(t, pool, "mate-"+uuid.NewString())
	newGroup(t, f.pool, "WG", f.author, f.mate)
	f.original = newRecipe(t, f.pool, f.author, "households", false)
	f.image = f.upload(0)
	f.first = f.put(t, f.author, f.original, f.image)
	return f
}

// images is a service over the same folder.
func (f copyFixture) images(t *testing.T, pool *pgxpool.Pool, minFree uint64) *recipe.ImageService {
	t.Helper()
	dir, err := recipe.OpenImageDir(f.path)
	if err != nil {
		t.Fatal(err)
	}
	return recipe.NewImageService(recipe.NewPostgresRepository(pool), dir, minFree)
}

var copyCrop = recipe.Crop{FocusX: 1, FocusY: 0, Zoom: 3}

// request is what the app of mate sends.
func (f copyFixture) request() recipe.NewRecipe {
	return recipe.NewRecipe{
		ID: uuid.Must(uuid.NewV7()), CopiedFromID: f.original, Content: minimalContent(),
		CopyImage: &recipe.CopyImage{ID: uuid.Must(uuid.NewV7()), OriginalID: f.image.ID, Crop: copyCrop},
	}
}

// create copies as mate; it must always store the recipe.
func (f copyFixture) create(t *testing.T, svc *recipe.Service, in recipe.NewRecipe) recipe.Recipe {
	t.Helper()
	rec, created, err := svc.Create(context.Background(), f.mate, in)
	if err != nil || !created {
		t.Fatalf("Create() = created %t, error %v; want created", created, err)
	}
	return rec
}

// requireReadable reads both files of an image as viewer.
func (f copyFixture) requireReadable(t *testing.T, viewer, id, imageID uuid.UUID) {
	t.Helper()
	for size, want := range map[recipe.ImageSize][]byte{recipe.ImageLarge: f.large, recipe.ImagePreview: f.preview} {
		content, err := f.svc.Open(context.Background(), viewer, id, imageID, size)
		if err != nil {
			t.Errorf("Open(%s) error = %v", size, err)
			continue
		}
		got, err := io.ReadAll(content)
		_ = content.Close()
		if err != nil || !bytes.Equal(got, want) {
			t.Errorf("Open(%s) = %d bytes, %v; want the %d uploaded ones", size, len(got), err, len(want))
		}
	}
}

// TestCopyImage: the copy has an image of its own, which stays whatever
// happens to the original afterwards.
func TestCopyImage(t *testing.T) {
	f := newCopyFixture(t, dbtest.NewPool(t))
	ctx := context.Background()
	in := f.request()

	rec := f.create(t, f.recipes, in)

	want := recipe.Image{ID: in.CopyImage.ID, Width: 120, Height: 80, FocusX: 1, FocusY: 0, Zoom: 3}
	if rec.Image == nil || *rec.Image != want || rec.ImageSeq <= f.first.Seq {
		t.Fatalf("image = %+v (seq %d), want %+v with a new seq", rec.Image, rec.ImageSeq, want)
	}
	requireState(t, "original", f.state(t, f.original), f.first)
	f.requireReadable(t, f.mate, rec.ID, want.ID)
	if n := f.files(t); n != 4 {
		t.Errorf("%d files, want 4", n)
	}

	// Files of its own, not links: a link has the same inode (os.SameFile).
	entries, err := os.ReadDir(f.path)
	if err != nil {
		t.Fatal(err)
	}
	var infos []os.FileInfo
	for _, e := range entries {
		info, err := os.Stat(filepath.Join(f.path, e.Name()))
		if err != nil {
			t.Fatal(err)
		}
		for _, other := range infos {
			if os.SameFile(info, other) {
				t.Errorf("%s and %s are the same file", info.Name(), other.Name())
			}
		}
		infos = append(infos, info)
	}

	t.Run("repeated, after the original is gone", func(t *testing.T) {
		if err := f.recipes.Delete(ctx, f.author, f.original); err != nil {
			t.Fatalf("Delete() error = %v", err)
		}
		again, created, err := f.recipes.Create(ctx, f.mate, in)
		if err != nil || created {
			t.Fatalf("Create() = created %t, error %v; want the stored recipe", created, err)
		}
		requireState(t, "repeated", recipe.ImageState{Image: again.Image, Seq: again.ImageSeq}, recipe.ImageState{Image: rec.Image, Seq: rec.ImageSeq})
		if n := f.files(t); n != 4 {
			t.Errorf("%d files, want still 4", n)
		}
	})

	t.Run("the account of the author is gone", func(t *testing.T) {
		exec(t, f.pool, `DELETE FROM users WHERE id = $1`, f.author)
		f.age(t)
		if n, err := f.svc.DeleteOrphans(ctx); n != 2 || err != nil {
			t.Errorf("DeleteOrphans() = %d, %v; want the 2 files of the original", n, err)
		}
		f.requireReadable(t, f.mate, rec.ID, want.ID)
	})

	t.Run("changed and removed like an uploaded one", func(t *testing.T) {
		cropped, err := f.svc.SetCrop(ctx, f.mate, rec.ID, want.ID, rec.ImageSeq, testCrop)
		if err != nil {
			t.Fatalf("SetCrop() error = %v", err)
		}
		if _, err := f.svc.Remove(ctx, f.mate, rec.ID, cropped.Seq); err != nil {
			t.Errorf("Remove() error = %v", err)
		}
	})
}

// TestCopyImage_missing: the recipe is stored without the image whenever the
// user may not have it or it cannot be copied.
func TestCopyImage_missing(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.NewPool(t)
	for name, tc := range map[string]struct {
		// before happens between opening the copy and saving it.
		before func(t *testing.T, f copyFixture)
		// full makes the disk too full for new images.
		full bool
	}{
		"image replaced": {before: func(t *testing.T, f copyFixture) {
			f.put(t, f.author, f.original, f.upload(f.state(t, f.original).Seq))
		}},
		"image removed": {before: func(t *testing.T, f copyFixture) {
			if _, err := f.svc.Remove(ctx, f.author, f.original, f.state(t, f.original).Seq); err != nil {
				t.Fatal(err)
			}
		}},
		"recipe deleted": {before: func(t *testing.T, f copyFixture) {
			if err := f.recipes.Delete(ctx, f.author, f.original); err != nil {
				t.Fatal(err)
			}
		}},
		"recipe made private": {before: func(t *testing.T, f copyFixture) {
			exec(t, f.pool, `UPDATE recipes SET visibility = 'private' WHERE id = $1`, f.original)
		}},
		"household left": {before: func(t *testing.T, f copyFixture) {
			exec(t, f.pool, `DELETE FROM group_members WHERE user_id = $1`, f.mate)
		}},
		"file missing after a restore": {before: func(t *testing.T, f copyFixture) {
			entries, err := os.ReadDir(f.path)
			if err != nil {
				t.Fatal(err)
			}
			if err := os.Remove(filepath.Join(f.path, entries[0].Name())); err != nil {
				t.Fatal(err)
			}
		}},
		"disk nearly full": {before: func(*testing.T, copyFixture) {}, full: true},
	} {
		t.Run(name, func(t *testing.T) {
			f := newCopyFixture(t, pool)
			tc.before(t, f)
			filesBefore := f.files(t)
			svc := f.recipes
			if tc.full {
				svc = recipe.NewService(recipe.NewPostgresRepository(f.pool), f.images(t, pool, math.MaxUint64))
			}

			rec := f.create(t, svc, f.request())

			if rec.Image != nil || rec.ImageSeq != 0 {
				t.Errorf("image = %+v (seq %d), want none and 0", rec.Image, rec.ImageSeq)
			}
			if n := f.files(t); n != filesBefore {
				t.Errorf("%d files, want still %d", n, filesBefore)
			}
		})
	}
}

// changingCopier copies the files and then lets something happen before the
// recipe is stored.
type changingCopier struct {
	*recipe.ImageService
	then func()
}

func (c changingCopier) CopyFiles(ctx context.Context, actor, recipeID, imageID uuid.UUID) (recipe.CopiedFiles, error) {
	files, err := c.ImageService.CopyFiles(ctx, actor, recipeID, imageID)
	c.then()
	return files, err
}

// TestCopyImage_changedMeanwhile: the original changes after its files were
// copied. The insert checks again, and the cleanup finds the files.
func TestCopyImage_changedMeanwhile(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.NewPool(t)
	for name, then := range map[string]func(t *testing.T, f copyFixture){
		"replaced": func(t *testing.T, f copyFixture) {
			f.put(t, f.author, f.original, f.upload(f.state(t, f.original).Seq))
		},
		// The same image ID again: only the files tell them apart.
		"removed and uploaded again": func(t *testing.T, f copyFixture) {
			removed, err := f.svc.Remove(ctx, f.author, f.original, f.state(t, f.original).Seq)
			if err != nil {
				t.Error(err)
			}
			again := f.image
			again.BaseSeq = removed.Seq
			f.put(t, f.author, f.original, again)
		},
		"made private": func(t *testing.T, f copyFixture) {
			exec(t, f.pool, `UPDATE recipes SET visibility = 'private' WHERE id = $1`, f.original)
		},
		"deleted": func(t *testing.T, f copyFixture) {
			if err := f.recipes.Delete(ctx, f.author, f.original); err != nil {
				t.Error(err)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			f := newCopyFixture(t, pool)
			repo := recipe.NewPostgresRepository(f.pool)
			svc := recipe.NewService(repo, changingCopier{f.svc, func() { then(t, f) }})

			rec := f.create(t, svc, f.request())

			if rec.Image != nil || rec.ImageSeq != 0 {
				t.Errorf("image = %+v (seq %d), want none and 0", rec.Image, rec.ImageSeq)
			}
			f.age(t)
			if _, err := f.svc.DeleteOrphans(ctx); err != nil {
				t.Fatalf("DeleteOrphans() error = %v", err)
			}
			want := 0
			if state, err := repo.ImageState(ctx, f.original); err == nil && state.Image != nil {
				want = 2
			} else if err != nil && !errors.Is(err, recipe.ErrNotFound) {
				t.Fatal(err)
			}
			if n := f.files(t); n != want {
				t.Errorf("%d files after the cleanup, want %d", n, want)
			}
		})
	}
}

// TestCopyImage_oneConnection: Create must not take a second connection
// while its transaction holds one, or a few copies at once block each other
// for ever (docs/conventions.md).
func TestCopyImage_oneConnection(t *testing.T) {
	f := newCopyFixture(t, dbtest.NewPool(t))
	ctx, cancel := context.WithTimeout(context.Background(), txTimeout)
	defer cancel()
	cfg := f.pool.Config() // a copy
	cfg.MaxConns, cfg.MinConns = 1, 0
	single, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer single.Close()
	svc := recipe.NewService(recipe.NewPostgresRepository(single), f.images(t, single, 0))

	rec, created, err := svc.Create(ctx, f.mate, f.request())
	if err != nil || !created || rec.Image == nil {
		t.Errorf("Create() = image %+v, created %t, error %v; want a copy with its image", rec.Image, created, err)
	}
}
