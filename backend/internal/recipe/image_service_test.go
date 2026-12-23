// Integration tests of recipe.ImageService with a real PostgreSQL and a real
// folder: the read rule, repeating, two devices and the cleanup all depend
// on what these two do.
package recipe_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/recipe"
)

// imageFixture is a service over a fresh database and a fresh folder.
type imageFixture struct {
	pool *pgxpool.Pool
	path string
	svc  *recipe.ImageService
	// large and preview are valid files, 120 x 80 and 64 x 43 px.
	large, preview []byte
}

func newImageFixture(t *testing.T) imageFixture {
	t.Helper()
	pool := dbtest.NewPool(t)
	path := t.TempDir()
	dir, err := recipe.OpenImageDir(path)
	if err != nil {
		t.Fatalf("OpenImageDir() error = %v", err)
	}
	return imageFixture{
		pool: pool, path: path,
		svc:     recipe.NewImageService(recipe.NewPostgresRepository(pool), dir, 0),
		large:   recipe.SampleJPEG(t, 120, 80),
		preview: recipe.SampleJPEG(t, 64, 43),
	}
}

var testCrop = recipe.Crop{FocusX: 0.25, FocusY: 0.75, Zoom: 1.5}

func (f imageFixture) upload(baseSeq int64) recipe.NewImage {
	return recipe.NewImage{
		ID: uuid.Must(uuid.NewV7()), BaseSeq: baseSeq, Crop: testCrop, Large: f.large, Preview: f.preview,
	}
}

// put uploads and fails the test on an error.
func (f imageFixture) put(t *testing.T, author, id uuid.UUID, in recipe.NewImage) recipe.ImageState {
	t.Helper()
	state, err := f.svc.Put(context.Background(), author, id, in)
	if err != nil {
		t.Fatalf("Put() error = %v", err)
	}
	return state
}

// files counts the files in the folder.
func (f imageFixture) files(t *testing.T) int {
	t.Helper()
	entries, err := os.ReadDir(f.path)
	if err != nil {
		t.Fatal(err)
	}
	return len(entries)
}

// age makes all files look two hours old.
func (f imageFixture) age(t *testing.T) {
	t.Helper()
	entries, err := os.ReadDir(f.path)
	if err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-2 * time.Hour)
	for _, e := range entries {
		if err := os.Chtimes(filepath.Join(f.path, e.Name()), old, old); err != nil {
			t.Fatal(err)
		}
	}
}

func (f imageFixture) state(t *testing.T, id uuid.UUID) recipe.ImageState {
	t.Helper()
	state, err := recipe.NewPostgresRepository(f.pool).ImageState(context.Background(), id)
	if err != nil {
		t.Fatalf("ImageState() error = %v", err)
	}
	return state
}

func requireState(t *testing.T, what string, got, want recipe.ImageState) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s: %+v (seq %d), want %+v (seq %d)", what, got.Image, got.Seq, want.Image, want.Seq)
	}
}

// TestImageService_readRule is the matrix of TestService_readRule for
// images: whoever may read the recipe may read its image, and only the
// author may change it.
func TestImageService_readRule(t *testing.T) {
	f := newImageFixture(t)
	ctx := context.Background()
	author := newUser(t, f.pool, "author")
	mate := newUser(t, f.pool, "mate")
	mateOfMate := newUser(t, f.pool, "mateOfMate")
	stranger := newUser(t, f.pool, "stranger")
	newGroup(t, f.pool, "WG", author, mate)
	newGroup(t, f.pool, "Verein", mateOfMate, mate)

	nobody := byVisibility{}
	for _, tc := range []struct {
		name     string
		viewer   uuid.UUID
		isAuthor bool
		visible  byVisibility
		hidden   byVisibility
	}{
		{"author", author, true, byVisibility{true, true, true}, byVisibility{true, true, true}},
		{"shares a household", mate, false, byVisibility{false, true, true}, nobody},
		{"shares a household with a mate only", mateOfMate, false, byVisibility{false, false, true}, nobody},
		{"shares no household", stranger, false, byVisibility{false, false, true}, nobody},
	} {
		for _, v := range []string{"private", "households", "public"} {
			for _, hidden := range []bool{false, true} {
				readable := tc.visible.get(v)
				if hidden {
					readable = tc.hidden.get(v)
				}
				var wantRead, wantWrite error
				switch {
				case !readable:
					wantRead, wantWrite = recipe.ErrImageNotFound, recipe.ErrNotFound
				case !tc.isAuthor:
					wantWrite = recipe.ErrForbidden
				}
				t.Run(fmt.Sprintf("%s/%s/hidden=%t", tc.name, v, hidden), func(t *testing.T) {
					id := newRecipe(t, f.pool, author, v, hidden)
					in := f.upload(0)
					before := f.put(t, author, id, in)

					for size, want := range map[recipe.ImageSize][]byte{recipe.ImageLarge: f.large, recipe.ImagePreview: f.preview} {
						content, err := f.svc.Open(ctx, tc.viewer, id, in.ID, size)
						if !errors.Is(err, wantRead) {
							t.Errorf("Open(%s) error = %v, want %v", size, err, wantRead)
						}
						if err != nil {
							continue
						}
						got, err := io.ReadAll(content)
						_ = content.Close()
						if err != nil || !bytes.Equal(got, want) {
							t.Errorf("Open(%s) = %d bytes, %v; want the %d uploaded ones", size, len(got), err, len(want))
						}
					}

					// Each write is valid, so only the rule can refuse it. An
					// invalid one gets the same answer: a stranger learns
					// nothing from the checks.
					writes := map[string]func() error{
						"SetCrop": func() error {
							_, err := f.svc.SetCrop(ctx, tc.viewer, id, in.ID, before.Seq, recipe.Crop{Zoom: 2})
							return err
						},
						"Put": func() error {
							_, err := f.svc.Put(ctx, tc.viewer, id, f.upload(f.state(t, id).Seq))
							return err
						},
						"Remove": func() error {
							_, err := f.svc.Remove(ctx, tc.viewer, id, f.state(t, id).Seq)
							return err
						},
					}
					for _, name := range []string{"SetCrop", "Put", "Remove"} {
						if err := writes[name](); !errors.Is(err, wantWrite) {
							t.Errorf("%s() error = %v, want %v", name, err, wantWrite)
						}
					}
					if wantWrite != nil {
						requireState(t, "after refused writes", f.state(t, id), before)
						if _, err := f.svc.Put(ctx, tc.viewer, id, recipe.NewImage{}); !errors.Is(err, wantWrite) {
							t.Errorf("invalid Put() error = %v, want %v", err, wantWrite)
						}
						if _, err := f.svc.SetCrop(ctx, tc.viewer, id, in.ID, 0, recipe.Crop{}); !errors.Is(err, wantWrite) {
							t.Errorf("invalid SetCrop() error = %v, want %v", err, wantWrite)
						}
					}
				})
			}
		}
	}
}

// TestImageService_life follows one image from the first upload to its
// removal, with every way of repeating and of coming too late.
func TestImageService_life(t *testing.T) {
	f := newImageFixture(t)
	ctx := context.Background()
	author := newUser(t, f.pool, "author")
	id := newRecipe(t, f.pool, author, "private", false)
	recipeSeq, _ := seqOf(t, f.pool, id)

	requireOutdated := func(t *testing.T, what string, err error) {
		t.Helper()
		if !errors.Is(err, recipe.ErrImageOutdated) {
			t.Errorf("%s: error = %v, want %v", what, err, recipe.ErrImageOutdated)
		}
	}

	t.Run("without an image", func(t *testing.T) {
		none := recipe.ImageState{}
		_, err := f.svc.Put(ctx, author, id, f.upload(77))
		requireOutdated(t, "only 0 is right for a first image", err)
		_, err = f.svc.SetCrop(ctx, author, id, uuid.New(), 0, testCrop)
		requireOutdated(t, "crop", err)
		state, err := f.svc.Remove(ctx, author, id, 77)
		if err != nil {
			t.Errorf("Remove() error = %v, want none", err)
		}
		requireState(t, "Remove()", state, none)
		if n := f.files(t); n != 0 {
			t.Errorf("%d files, want none", n)
		}
		// The repository alone keeps the rule as well: the service looks
		// before, but only the statement is safe against a second device.
		ok, err := recipe.NewPostgresRepository(f.pool).PutImage(ctx, id, 77, uuid.New(), *testImage())
		if err != nil || ok {
			t.Errorf("PutImage() from 77 = %t, %v; want false", ok, err)
		}
	})

	in := f.upload(0)
	first := f.put(t, author, id, in)
	t.Run("first upload", func(t *testing.T) {
		want := &recipe.Image{ID: in.ID, Width: 120, Height: 80, FocusX: 0.25, FocusY: 0.75, Zoom: 1.5}
		requireState(t, "Put()", first, recipe.ImageState{Image: want, Seq: first.Seq})
		if first.Seq <= recipeSeq {
			t.Errorf("seq = %d, want above %d", first.Seq, recipeSeq)
		}
	})

	t.Run("repeated upload changes nothing, not even the crop", func(t *testing.T) {
		for _, base := range []int64{0, first.Seq, 5000} {
			again := in
			again.BaseSeq, again.Crop = base, recipe.Crop{Zoom: 3}
			requireState(t, fmt.Sprintf("base %d", base), f.put(t, author, id, again), first)
		}
		if n := f.files(t); n != 2 {
			t.Errorf("%d files, want 2", n)
		}
	})

	crop := recipe.Crop{FocusX: 1, FocusY: 0, Zoom: 4}
	cropped, err := f.svc.SetCrop(ctx, author, id, in.ID, first.Seq, crop)
	t.Run("crop", func(t *testing.T) {
		if err != nil {
			t.Fatalf("SetCrop() error = %v", err)
		}
		want := &recipe.Image{ID: in.ID, Width: 120, Height: 80, FocusX: 1, FocusY: 0, Zoom: 4}
		requireState(t, "SetCrop()", cropped, recipe.ImageState{Image: want, Seq: cropped.Seq})
		if cropped.Seq <= first.Seq {
			t.Errorf("seq = %d, want above %d", cropped.Seq, first.Seq)
		}
		again, err := f.svc.SetCrop(ctx, author, id, in.ID, first.Seq, crop)
		if err != nil {
			t.Errorf("repeated SetCrop() error = %v", err)
		}
		requireState(t, "repeated SetCrop()", again, cropped)
		_, err = f.svc.SetCrop(ctx, author, id, in.ID, first.Seq, testCrop)
		requireOutdated(t, "another crop from the old base", err)
		// Another image is always outdated, also with the same crop.
		_, err = f.svc.SetCrop(ctx, author, id, uuid.New(), cropped.Seq, crop)
		requireOutdated(t, "crop of another image", err)
	})

	second := f.upload(cropped.Seq)
	replaced := f.put(t, author, id, second)
	t.Run("replaced", func(t *testing.T) {
		if _, err := f.svc.Open(ctx, author, id, in.ID, recipe.ImageLarge); !errors.Is(err, recipe.ErrImageNotFound) {
			t.Errorf("Open() of the old image: error = %v, want %v", err, recipe.ErrImageNotFound)
		}
		// The first try of the first image arrives very late.
		_, err := f.svc.Put(ctx, author, id, in)
		requireOutdated(t, "late first upload", err)
		_, err = f.svc.Remove(ctx, author, id, cropped.Seq)
		requireOutdated(t, "remove from the old base", err)
		requireState(t, "stored", f.state(t, id), replaced)
		if n := f.files(t); n != 4 {
			t.Errorf("%d files, want 4: refused uploads write none, replaced ones wait for the cleanup", n)
		}
	})

	t.Run("removed", func(t *testing.T) {
		removed, err := f.svc.Remove(ctx, author, id, replaced.Seq)
		if err != nil || removed.Image != nil || removed.Seq <= replaced.Seq {
			t.Fatalf("Remove() = %+v, %v; want no image and a new seq", removed, err)
		}
		again, err := f.svc.Remove(ctx, author, id, replaced.Seq)
		if err != nil {
			t.Errorf("repeated Remove() error = %v", err)
		}
		requireState(t, "repeated Remove()", again, removed)
		if _, err := f.svc.Open(ctx, author, id, second.ID, recipe.ImagePreview); !errors.Is(err, recipe.ErrImageNotFound) {
			t.Errorf("Open() error = %v, want %v", err, recipe.ErrImageNotFound)
		}
		_, err = f.svc.Put(ctx, author, id, f.upload(0))
		requireOutdated(t, "0 is only right before the first image", err)
		f.put(t, author, id, f.upload(removed.Seq))
	})

	t.Run("the recipe itself never changed", func(t *testing.T) {
		if seq, _ := seqOf(t, f.pool, id); seq != recipeSeq {
			t.Errorf("server_seq = %d, want %d", seq, recipeSeq)
		}
	})

	t.Run("invalid", func(t *testing.T) {
		base := f.state(t, id)
		files := f.files(t)
		broken := f.upload(base.Seq)
		broken.Large = broken.Large[:len(broken.Large)/2]
		if _, err := f.svc.Put(ctx, author, id, broken); !errors.Is(err, recipe.ErrImageInvalid) {
			t.Errorf("half a file: error = %v, want %v", err, recipe.ErrImageInvalid)
		}
		for _, crop := range []recipe.Crop{
			{FocusX: -0.01, Zoom: 1},
			{FocusX: 1.01, Zoom: 1},
			{FocusY: -0.01, Zoom: 1},
			{FocusY: 1.01, Zoom: 1},
			{Zoom: 0.99},
			{Zoom: 4.01},
		} {
			in := f.upload(base.Seq)
			in.Crop = crop
			if _, err := f.svc.Put(ctx, author, id, in); !errors.Is(err, recipe.ErrImageInvalid) {
				t.Errorf("Put() with %+v: error = %v, want %v", crop, err, recipe.ErrImageInvalid)
			}
			if _, err := f.svc.SetCrop(ctx, author, id, base.Image.ID, base.Seq, crop); !errors.Is(err, recipe.ErrImageInvalid) {
				t.Errorf("SetCrop(%+v) error = %v, want %v", crop, err, recipe.ErrImageInvalid)
			}
		}
		requireState(t, "stored", f.state(t, id), base)
		if n := f.files(t); n != files {
			t.Errorf("%d files, want still %d", n, files)
		}
	})

	t.Run("the file is gone, as after a restore", func(t *testing.T) {
		state := f.state(t, id)
		version := func() string {
			content, err := f.svc.Open(ctx, author, id, state.Image.ID, recipe.ImageLarge)
			if err != nil {
				t.Fatalf("Open() error = %v", err)
			}
			_ = content.Close()
			return content.Version
		}
		if a, b := version(), version(); a != b {
			t.Errorf("Version = %s, then %s; want the same for the same file", a, b)
		}
		names, _ := filepath.Glob(filepath.Join(f.path, "*"))
		for _, name := range names {
			if err := os.Remove(name); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := f.svc.Open(ctx, author, id, state.Image.ID, recipe.ImageLarge); !errors.Is(err, recipe.ErrImageNotFound) {
			t.Errorf("Open() error = %v, want %v", err, recipe.ErrImageNotFound)
		}
	})

	// The disk fails: the upload does, too, and the row stays as it was.
	t.Run("files cannot be written", func(t *testing.T) {
		before := f.state(t, id)
		if err := os.RemoveAll(f.path); err != nil {
			t.Fatal(err)
		}
		if _, err := f.svc.Put(ctx, author, id, f.upload(before.Seq)); err == nil {
			t.Error("Put() without a folder: no error")
		}
		requireState(t, "stored", f.state(t, id), before)
	})
}

// TestImageService_noSpace: with too little space on the disk only new images
// are refused. No disk has the space this service asks for, so none has to
// be filled for the test.
func TestImageService_noSpace(t *testing.T) {
	f := newImageFixture(t)
	ctx := context.Background()
	author := newUser(t, f.pool, "author")
	id := newRecipe(t, f.pool, author, "private", false)
	empty := newRecipe(t, f.pool, author, "private", false)
	in := f.upload(0)
	stored := f.put(t, author, id, in)

	dir, err := recipe.OpenImageDir(f.path)
	if err != nil {
		t.Fatal(err)
	}
	full := recipe.NewImageService(recipe.NewPostgresRepository(f.pool), dir, math.MaxUint64)

	for name, upload := range map[string]struct {
		recipe uuid.UUID
		in     recipe.NewImage
	}{
		"first image": {empty, f.upload(0)},
		"replacement": {id, f.upload(stored.Seq)},
	} {
		before := f.state(t, upload.recipe)
		if _, err := full.Put(ctx, author, upload.recipe, upload.in); !errors.Is(err, recipe.ErrImageNoSpace) {
			t.Errorf("%s: error = %v, want %v", name, err, recipe.ErrImageNoSpace)
		}
		requireState(t, name, f.state(t, upload.recipe), before)
	}
	if n := f.files(t); n != 2 {
		t.Errorf("%d files, want still 2", n)
	}

	// The answer of the upload got lost: it needs no more space.
	again, err := full.Put(ctx, author, id, in)
	if err != nil {
		t.Errorf("repeated Put() error = %v, want none", err)
	}
	requireState(t, "repeated Put()", again, stored)
	// Trying again later cannot help here, so the app has to learn it now.
	if _, err := full.Put(ctx, author, id, f.upload(0)); !errors.Is(err, recipe.ErrImageOutdated) {
		t.Errorf("Put() from an old base: error = %v, want %v", err, recipe.ErrImageOutdated)
	}

	content, err := full.Open(ctx, author, id, in.ID, recipe.ImageLarge)
	if err != nil {
		t.Fatalf("Open() error = %v", err)
	}
	_ = content.Close()
	cropped, err := full.SetCrop(ctx, author, id, in.ID, stored.Seq, recipe.Crop{Zoom: 2})
	if err != nil {
		t.Fatalf("SetCrop() error = %v", err)
	}
	if _, err := full.Remove(ctx, author, id, cropped.Seq); err != nil {
		t.Errorf("Remove() error = %v", err)
	}

	// Enough space again: the same upload goes through.
	f.put(t, author, empty, f.upload(0))
}

// TestImageService_twoDevices: of several uploads from the same base exactly
// one wins, as the first image and as a replacement. The same upload sent
// twice at once succeeds twice.
func TestImageService_twoDevices(t *testing.T) {
	f := newImageFixture(t)
	author := newUser(t, f.pool, "author")
	id := newRecipe(t, f.pool, author, "private", false)

	race := func(ins []recipe.NewImage) (won int) {
		errs := make([]error, len(ins))
		var wg sync.WaitGroup
		for i, in := range ins {
			wg.Go(func() { _, errs[i] = f.svc.Put(context.Background(), author, id, in) })
		}
		wg.Wait()
		for _, err := range errs {
			switch {
			case err == nil:
				won++
			case !errors.Is(err, recipe.ErrImageOutdated):
				t.Errorf("Put() error = %v, want none or %v", err, recipe.ErrImageOutdated)
			}
		}
		return won
	}

	for round := range 5 {
		base := f.state(t, id).Seq
		if won := race([]recipe.NewImage{f.upload(base), f.upload(base), f.upload(base)}); won != 1 {
			t.Errorf("round %d: %d uploads won, want 1", round, won)
		}
		same := f.upload(f.state(t, id).Seq)
		if won := race([]recipe.NewImage{same, same, same}); won != 3 {
			t.Errorf("round %d: %d of 3 equal uploads succeeded, want all", round, won)
		}
	}
}

// TestImageService_deletedMeanwhile: the recipe or the account is deleted in
// a transaction that is still open when the image is uploaded. The upload
// saw the recipe, so it writes its files, then waits for the delete and
// must fail with ErrNotFound. The cleanup finds the files.
func TestImageService_deletedMeanwhile(t *testing.T) {
	f := newImageFixture(t)
	ctx := context.Background()
	newUser(t, f.pool, "somebody else") // so the database is not without users

	for _, withImage := range []bool{false, true} {
		for _, what := range []string{"recipe", "account"} {
			t.Run(fmt.Sprintf("%s, has an image: %t", what, withImage), func(t *testing.T) {
				author := newUser(t, f.pool, fmt.Sprintf("author-%s-%t", what, withImage))
				id := newRecipe(t, f.pool, author, "private", false)
				in := f.upload(0)
				if withImage {
					in = f.upload(f.put(t, author, id, in).Seq)
				}
				filesBefore := f.files(t)

				del, err := f.pool.Begin(ctx)
				if err != nil {
					t.Fatalf("begin: %v", err)
				}
				defer func() { _ = del.Rollback(ctx) }()
				// Like account.Service: the recipes first, then the user.
				if _, err := del.Exec(ctx, `DELETE FROM recipes WHERE author_id = $1`, author); err != nil {
					t.Fatalf("delete recipes: %v", err)
				}
				if what == "account" {
					if _, err := del.Exec(ctx, `DELETE FROM users WHERE id = $1`, author); err != nil {
						t.Fatalf("delete user: %v", err)
					}
				}

				done := make(chan error, 1)
				go func() {
					_, err := f.svc.Put(ctx, author, id, in)
					done <- err
				}()
				waitForLock(t, f.pool)
				if err := del.Commit(ctx); err != nil {
					t.Fatalf("commit delete: %v", err)
				}
				select {
				case err := <-done:
					if !errors.Is(err, recipe.ErrNotFound) {
						t.Errorf("Put() error = %v, want %v", err, recipe.ErrNotFound)
					}
				case <-time.After(txTimeout):
					t.Fatal("Put() did not finish")
				}
				if n := f.files(t); n != filesBefore+2 {
					t.Errorf("%d files, want %d", n, filesBefore+2)
				}
				if n := countImages(t, f.pool); n != 0 {
					t.Errorf("%d rows, want none", n)
				}

				// Young files stay: the job cannot know that this upload is over.
				if n, err := f.svc.DeleteOrphans(ctx); n != 0 || err != nil {
					t.Errorf("DeleteOrphans() = %d, %v; want 0", n, err)
				}
				f.age(t)
				if n, err := f.svc.DeleteOrphans(ctx); int(n) != filesBefore+2 || err != nil {
					t.Errorf("DeleteOrphans() = %d, %v; want %d", n, err, filesBefore+2)
				}
				if n := f.files(t); n != 0 {
					t.Errorf("%d files left, want none", n)
				}
			})
		}
	}
}

// waitForLock waits until a query of this database waits for a lock.
func waitForLock(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	deadline := time.Now().Add(txTimeout)
	for time.Now().Before(deadline) {
		var waiting bool
		err := pool.QueryRow(context.Background(),
			`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database())`).Scan(&waiting)
		if err != nil {
			t.Fatalf("read pg_stat_activity: %v", err)
		}
		if waiting {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("no query waits for a lock")
}

func TestImageService_DeleteOrphans(t *testing.T) {
	f := newImageFixture(t)
	ctx := context.Background()
	author := newUser(t, f.pool, "author")
	kept := newRecipe(t, f.pool, author, "private", false)
	changed := newRecipe(t, f.pool, author, "private", false)
	keptIn := f.upload(0)
	f.put(t, author, kept, keptIn)
	state := f.put(t, author, changed, f.upload(0))
	state = f.put(t, author, changed, f.upload(state.Seq))
	if _, err := f.svc.Remove(ctx, author, changed, state.Seq); err != nil {
		t.Fatalf("Remove() error = %v", err)
	}
	for _, name := range []string{uuid.NewString() + "-large.jpg.tmp", "notes.txt"} {
		if err := os.WriteFile(filepath.Join(f.path, name), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	f.age(t)
	// Not old enough: its upload could still be running. 55 minutes and not
	// one, so that the test also notices a shorter time.
	young := uuid.NewString() + "-large.jpg"
	if err := os.WriteFile(filepath.Join(f.path, young), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	almost := time.Now().Add(-55 * time.Minute)
	if err := os.Chtimes(filepath.Join(f.path, young), almost, almost); err != nil {
		t.Fatal(err)
	}
	const all = 2 + 2 + 2 + 1 + 1 + 1

	requireNothingDeleted := func(t *testing.T, svc *recipe.ImageService, ctx context.Context) {
		t.Helper()
		if n, err := svc.DeleteOrphans(ctx); n != 0 || err == nil {
			t.Errorf("DeleteOrphans() = %d, %v; want 0 and an error", n, err)
		}
		if n := f.files(t); n != all {
			t.Errorf("%d files, want all %d", n, all)
		}
	}
	t.Run("the database fails: nothing is deleted", func(t *testing.T) {
		cancelled, cancel := context.WithCancel(ctx)
		cancel()
		requireNothingDeleted(t, f.svc, cancelled)
	})
	t.Run("a new database next to old images: nothing is deleted", func(t *testing.T) {
		dir, err := recipe.OpenImageDir(f.path)
		if err != nil {
			t.Fatal(err)
		}
		empty := recipe.NewImageService(recipe.NewPostgresRepository(dbtest.NewPool(t)), dir, 0)
		requireNothingDeleted(t, empty, ctx)
	})

	t.Run("deletes what no image uses", func(t *testing.T) {
		// The replaced image, the removed one and the temporary file.
		if n, err := f.svc.DeleteOrphans(ctx); n != 5 || err != nil {
			t.Errorf("DeleteOrphans() = %d, %v; want 5", n, err)
		}
		if n := f.files(t); n != 4 {
			t.Errorf("%d files left, want the image in use, the young file and the note", n)
		}
		if _, err := os.Stat(filepath.Join(f.path, young)); err != nil {
			t.Errorf("file of 55 minutes: %v, want it to stay", err)
		}
		for _, size := range []recipe.ImageSize{recipe.ImageLarge, recipe.ImagePreview} {
			content, err := f.svc.Open(ctx, author, kept, keptIn.ID, size)
			if err != nil {
				t.Fatalf("Open(%s) error = %v", size, err)
			}
			_ = content.Close()
		}
		if n, err := f.svc.DeleteOrphans(ctx); n != 0 || err != nil {
			t.Errorf("second DeleteOrphans() = %d, %v; want 0", n, err)
		}
	})
}
