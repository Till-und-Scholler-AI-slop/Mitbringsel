package recipe

import (
	"bytes"
	"context"
	"errors"
	"maps"
	"math"
	"slices"
	"testing"

	"github.com/google/uuid"
)

var errRepo = errors.New("repository failure")

// fakeRecipe is one stored recipe of the fake.
type fakeRecipe struct {
	author  uuid.UUID
	content Content
	seq     int64
	// copiedFrom is what Insert got; the fake stores it without the rule
	// of InsertRecipe (tested against PostgreSQL).
	copiedFrom uuid.UUID
}

// saveKey is one save: user saved recipe.
type saveKey struct{ user, recipe uuid.UUID }

// fakeRepo keeps recipes in a map. InTx copies the map and puts it back if
// fn fails, like a rolled-back transaction would. The read rule lives in SQL
// and is tested against PostgreSQL (service_matrix_test.go); here a reader
// is simply listed in readers.
type fakeRepo struct {
	recipes map[uuid.UUID]fakeRecipe
	// readers maps a recipe ID to the users besides the author who may
	// read it.
	readers map[uuid.UUID]map[uuid.UUID]bool
	saves   map[saveKey]bool
	seq     int64

	// failIngredients makes ReplaceIngredients fail, to test the rollback.
	failIngredients bool
	// failGet makes GetReadable fail with this error.
	failGet error
	// deleteMisses makes Delete find no row, as if a request at the same
	// moment deleted the recipe first.
	deleteMisses bool
	// deleteAfterAuthorCheck deletes the recipe right after
	// ReadableAuthorOf, as if another device deleted it between the check
	// and the update.
	deleteAfterAuthorCheck bool
	// originalGone makes the next Insert of a copy fail with
	// errOriginalGone, as if the original was deleted while the insert
	// waited for it.
	originalGone bool
	// imageCopies are the calls of InsertImageCopy.
	imageCopies []imageCopy
}

type imageCopy struct {
	recipe, original uuid.UUID
	img              CopyImage
	files            CopiedFiles
}

func newFakeRepo() *fakeRepo {
	return &fakeRepo{
		recipes: map[uuid.UUID]fakeRecipe{},
		readers: map[uuid.UUID]map[uuid.UUID]bool{},
		saves:   map[saveKey]bool{},
	}
}

func (r *fakeRepo) InTx(_ context.Context, fn func(tx Repository) error) error {
	recipes, saves, seq := maps.Clone(r.recipes), maps.Clone(r.saves), r.seq
	if err := fn(r); err != nil {
		r.recipes, r.saves, r.seq = recipes, saves, seq
		return err
	}
	return nil
}

// readable is the read rule of the fake: the author and the listed readers.
func (r *fakeRepo) readable(viewer, id uuid.UUID) bool {
	rec, ok := r.recipes[id]
	return ok && (rec.author == viewer || r.readers[id][viewer])
}

func (r *fakeRepo) CountByAuthor(_ context.Context, author uuid.UUID) (int, error) {
	n := 0
	for _, rec := range r.recipes {
		if rec.author == author {
			n++
		}
	}
	return n, nil
}

func (r *fakeRepo) Insert(_ context.Context, id, author, copiedFrom uuid.UUID, c Content) error {
	if _, ok := r.recipes[id]; ok {
		return ErrIDTaken
	}
	if r.originalGone && copiedFrom != uuid.Nil {
		r.originalGone = false
		return errOriginalGone
	}
	r.seq++
	c.Ingredients = nil // stored by ReplaceIngredients, like in PostgreSQL
	r.recipes[id] = fakeRecipe{author: author, content: c, seq: r.seq, copiedFrom: copiedFrom}
	return nil
}

// InsertImageCopy only notes that it was asked: which original it accepts is
// a rule of the query, tested against PostgreSQL.
func (r *fakeRepo) InsertImageCopy(_ context.Context, id, _, original uuid.UUID, img CopyImage, files CopiedFiles) (bool, error) {
	r.imageCopies = append(r.imageCopies, imageCopy{id, original, img, files})
	return true, nil
}

func (r *fakeRepo) AuthorOf(_ context.Context, id uuid.UUID) (uuid.UUID, error) {
	rec, ok := r.recipes[id]
	if !ok {
		return uuid.Nil, ErrNotFound
	}
	return rec.author, nil
}

func (r *fakeRepo) ReadableAuthorOf(_ context.Context, viewer, id uuid.UUID) (uuid.UUID, error) {
	if !r.readable(viewer, id) {
		return uuid.Nil, ErrNotFound
	}
	rec := r.recipes[id]
	if r.deleteAfterAuthorCheck {
		delete(r.recipes, id)
	}
	return rec.author, nil
}

func (r *fakeRepo) GetReadable(_ context.Context, viewer, id uuid.UUID) (Recipe, error) {
	if r.failGet != nil {
		return Recipe{}, r.failGet
	}
	if !r.readable(viewer, id) {
		return Recipe{}, ErrNotFound
	}
	return r.view(viewer, id), nil
}

func (r *fakeRepo) GetManyReadable(_ context.Context, viewer uuid.UUID, ids []uuid.UUID) ([]Recipe, error) {
	if r.failGet != nil {
		return nil, r.failGet
	}
	out := []Recipe{}
	for _, id := range ids {
		if r.readable(viewer, id) {
			out = append(out, r.view(viewer, id))
		}
	}
	slices.SortFunc(out, func(a, b Recipe) int { return bytes.Compare(a.ID[:], b.ID[:]) })
	return out, nil
}

// Collection of the fake: the reader of a recipe stands for a household
// mate of its author. Ordered by ID, not by date; the order is tested
// against PostgreSQL.
func (r *fakeRepo) Collection(_ context.Context, viewer uuid.UUID) ([]Summary, error) {
	if r.failGet != nil {
		return nil, r.failGet
	}
	out := []Summary{}
	for id, rec := range r.recipes {
		if !r.readable(viewer, id) {
			continue
		}
		saved := r.saves[saveKey{viewer, id}]
		out = append(out, Summary{
			ID: id, ServerSeq: rec.seq, Title: rec.content.Title, Saved: saved,
			Relations: relationsOf(rec.author == viewer, saved, r.readers[id][viewer]),
		})
	}
	slices.SortFunc(out, func(a, b Summary) int { return bytes.Compare(a.ID[:], b.ID[:]) })
	return out, nil
}

// view is the stored recipe as viewer sees it.
func (r *fakeRepo) view(viewer, id uuid.UUID) Recipe {
	rec := r.recipes[id]
	return Recipe{
		ID: id, Author: Author{ID: rec.author}, Content: rec.content, ServerSeq: rec.seq,
		Saved: r.saves[saveKey{viewer, id}],
	}
}

func (r *fakeRepo) UpdateIfCurrent(_ context.Context, id, author uuid.UUID, baseSeq int64, c Content) (bool, error) {
	rec, ok := r.recipes[id]
	if !ok || rec.author != author || rec.seq != baseSeq {
		return false, nil
	}
	r.seq++
	c.Ingredients = rec.content.Ingredients
	r.recipes[id] = fakeRecipe{author: author, content: c, seq: r.seq}
	return true, nil
}

func (r *fakeRepo) ReplaceIngredients(_ context.Context, id uuid.UUID, ingredients []Ingredient) error {
	if r.failIngredients {
		return errRepo
	}
	rec := r.recipes[id]
	rec.content.Ingredients = ingredients
	r.recipes[id] = rec
	return nil
}

func (r *fakeRepo) Delete(_ context.Context, id, author uuid.UUID) (bool, error) {
	rec, ok := r.recipes[id]
	if r.deleteMisses || !ok || rec.author != author {
		return false, nil
	}
	delete(r.recipes, id)
	return true, nil
}

func (r *fakeRepo) AddSave(_ context.Context, user, id uuid.UUID) (bool, error) {
	if _, ok := r.recipes[id]; !ok {
		return false, ErrNotFound
	}
	key := saveKey{user, id}
	if r.saves[key] {
		return false, nil
	}
	r.saves[key] = true
	return true, nil
}

func (r *fakeRepo) CountReadableSaves(_ context.Context, user uuid.UUID) (int, error) {
	n := 0
	for key := range r.saves {
		if key.user == user && r.readable(user, key.recipe) {
			n++
		}
	}
	return n, nil
}

func (r *fakeRepo) RemoveSave(_ context.Context, user, id uuid.UUID) error {
	delete(r.saves, saveKey{user, id})
	return nil
}

// fixture is one stored recipe of author, readable by reader (a household
// mate) and not by stranger.
type fixture struct {
	repo                     *fakeRepo
	svc                      *Service
	author, reader, stranger uuid.UUID
	recipe                   Recipe
}

func newFixture(t *testing.T) fixture {
	t.Helper()
	f := fixture{repo: newFakeRepo(), author: uuid.New(), reader: uuid.New(), stranger: uuid.New()}
	f.svc = NewService(f.repo, nil)
	c := validContent()
	c.Steps = []string{"Teig rühren"}
	c.Ingredients = []Ingredient{{Name: "Mehl"}}
	rec, created, err := f.svc.Create(context.Background(), f.author, NewRecipe{Content: c})
	if err != nil || !created {
		t.Fatalf("Create() = created %t, error %v", created, err)
	}
	f.recipe = rec
	f.repo.readers[rec.ID] = map[uuid.UUID]bool{f.reader: true}
	return f
}

// stored returns the stored state of the fixture's recipe.
func (f fixture) stored(t *testing.T) fakeRecipe {
	t.Helper()
	rec, ok := f.repo.recipes[f.recipe.ID]
	if !ok {
		t.Fatalf("recipe is gone")
	}
	return rec
}

func TestService_Create(t *testing.T) {
	ctx := context.Background()

	t.Run("stores the cleaned content with the ingredients", func(t *testing.T) {
		repo := newFakeRepo()
		actor, id := uuid.New(), uuid.Must(uuid.NewV7())
		c := validContent()
		c.Title = "  Pfannkuchen \n"
		c.Ingredients = []Ingredient{{Name: " Mehl "}}

		rec, created, err := NewService(repo, nil).Create(ctx, actor, NewRecipe{ID: id, Content: c})
		if err != nil || !created {
			t.Fatalf("Create() = created %t, error %v", created, err)
		}
		if rec.ID != id || rec.Author.ID != actor {
			t.Errorf("ID, author = %v, %v; want %v, %v", rec.ID, rec.Author.ID, id, actor)
		}
		if rec.Title != "Pfannkuchen" || len(rec.Ingredients) != 1 || rec.Ingredients[0].Name != "Mehl" {
			t.Errorf("stored content = %+v, want it trimmed and with its ingredient", rec.Content)
		}
	})

	t.Run("picks a UUIDv7 if the client sends none", func(t *testing.T) {
		rec, _, err := NewService(newFakeRepo(), nil).Create(ctx, uuid.New(), NewRecipe{Content: validContent()})
		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		if rec.ID == uuid.Nil || rec.ID.Version() != 7 {
			t.Errorf("ID = %v (version %d), want a UUIDv7", rec.ID, rec.ID.Version())
		}
	})

	invalid := []struct {
		name    string
		change  func(c *Content)
		wantErr error
	}{
		{"empty title", func(c *Content) { c.Title = " " }, ErrInvalidTitle},
		{"public", func(c *Content) { c.Visibility = VisibilityPublic }, ErrPublicDisabled},
		{"ingredient points at a missing step", func(c *Content) {
			step := 1
			c.Ingredients = []Ingredient{{Name: "Mehl", Step: &step}}
		}, ErrInvalidIngredients},
	}
	for _, tt := range invalid {
		t.Run("refuses "+tt.name, func(t *testing.T) {
			repo := newFakeRepo()
			c := validContent()
			tt.change(&c)
			_, _, err := NewService(repo, nil).Create(ctx, uuid.New(), NewRecipe{Content: c})
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("Create() error = %v, want %v", err, tt.wantErr)
			}
			if len(repo.recipes) != 0 {
				t.Errorf("an invalid recipe was stored")
			}
		})
	}

	t.Run("rolls back if the ingredients fail", func(t *testing.T) {
		repo := newFakeRepo()
		repo.failIngredients = true
		_, _, err := NewService(repo, nil).Create(ctx, uuid.New(), NewRecipe{Content: validContent()})
		if !errors.Is(err, errRepo) {
			t.Fatalf("Create() error = %v, want %v", err, errRepo)
		}
		if len(repo.recipes) != 0 {
			t.Errorf("a recipe without its ingredients was stored")
		}
	})
}

func TestService_Create_repeated(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	other := validContent()
	other.Title = "Etwas anderes"

	t.Run("by the author returns the stored recipe unchanged", func(t *testing.T) {
		rec, created, err := f.svc.Create(ctx, f.author, NewRecipe{ID: f.recipe.ID, Content: other})
		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		if created {
			t.Errorf("created = true, want false")
		}
		if rec.Title != f.recipe.Title || rec.ServerSeq != f.recipe.ServerSeq {
			t.Errorf("got %q (seq %d), want the stored %q (seq %d)", rec.Title, rec.ServerSeq, f.recipe.Title, f.recipe.ServerSeq)
		}
	})

	t.Run("by someone else is ErrIDTaken", func(t *testing.T) {
		for _, actor := range []uuid.UUID{f.reader, f.stranger} {
			_, _, err := f.svc.Create(ctx, actor, NewRecipe{ID: f.recipe.ID, Content: other})
			if !errors.Is(err, ErrIDTaken) {
				t.Errorf("Create() error = %v, want %v", err, ErrIDTaken)
			}
		}
		if got := f.stored(t); got.author != f.author || got.content.Title != f.recipe.Title {
			t.Errorf("stored recipe changed: %+v", got)
		}
	})
}

func TestService_Create_limit(t *testing.T) {
	ctx := context.Background()
	repo := newFakeRepo()
	svc := NewService(repo, nil)
	actor := uuid.New()
	var last Recipe
	for i := range MaxRecipesPerUser {
		rec, _, err := svc.Create(ctx, actor, NewRecipe{Content: validContent()})
		if err != nil {
			t.Fatalf("Create() #%d error = %v", i+1, err)
		}
		last = rec
	}

	if _, _, err := svc.Create(ctx, actor, NewRecipe{Content: validContent()}); !errors.Is(err, ErrTooManyRecipes) {
		t.Errorf("Create() over the limit error = %v, want %v", err, ErrTooManyRecipes)
	}
	if len(repo.recipes) != MaxRecipesPerUser {
		t.Errorf("%d recipes stored, want %d", len(repo.recipes), MaxRecipesPerUser)
	}

	// The repeat of a stored create is no new recipe.
	rec, created, err := svc.Create(ctx, actor, NewRecipe{ID: last.ID, Content: validContent()})
	if err != nil || created || rec.ID != last.ID {
		t.Errorf("repeated Create() at the limit = %v, created %t, error %v; want the stored recipe", rec.ID, created, err)
	}

	// The limit is per user.
	if _, _, err := svc.Create(ctx, uuid.New(), NewRecipe{Content: validContent()}); err != nil {
		t.Errorf("Create() by another user error = %v", err)
	}
}

func TestService_Get(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)

	for _, actor := range []uuid.UUID{f.author, f.reader} {
		if rec, err := f.svc.Get(ctx, actor, f.recipe.ID); err != nil || rec.ID != f.recipe.ID {
			t.Errorf("Get() = %v, error %v; want the recipe", rec.ID, err)
		}
	}
	if _, err := f.svc.Get(ctx, f.stranger, f.recipe.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("Get() by a stranger error = %v, want %v", err, ErrNotFound)
	}
	if _, err := f.svc.Get(ctx, f.author, uuid.New()); !errors.Is(err, ErrNotFound) {
		t.Errorf("Get() of an unknown ID error = %v, want %v", err, ErrNotFound)
	}

	f.repo.failGet = errRepo
	if _, err := f.svc.Get(ctx, f.author, f.recipe.ID); !errors.Is(err, errRepo) || errors.Is(err, ErrNotFound) {
		t.Errorf("Get() with a failing repository error = %v, want %v", err, errRepo)
	}
}

func TestService_Replace(t *testing.T) {
	changed := validContent()
	changed.Title = "  Crêpes "
	changed.Ingredients = []Ingredient{{Name: "Eier"}, {Name: "Milch"}}
	invalid := validContent()
	invalid.Title = ""

	tests := []struct {
		name    string
		actor   func(f fixture) uuid.UUID
		baseSeq func(f fixture) int64
		content Content
		wantErr error
	}{
		{name: "author from the current version", content: changed},
		{
			name:    "author from an outdated version",
			baseSeq: func(f fixture) int64 { return f.recipe.ServerSeq - 1 },
			content: changed, wantErr: ErrOutdated,
		},
		{name: "author with invalid content", content: invalid, wantErr: ErrInvalidTitle},
		{name: "reader", actor: func(f fixture) uuid.UUID { return f.reader }, content: changed, wantErr: ErrForbidden},
		// Access comes before the content: a stranger learns nothing.
		{name: "reader with invalid content", actor: func(f fixture) uuid.UUID { return f.reader }, content: invalid, wantErr: ErrForbidden},
		{name: "stranger", actor: func(f fixture) uuid.UUID { return f.stranger }, content: changed, wantErr: ErrNotFound},
		{name: "stranger with invalid content", actor: func(f fixture) uuid.UUID { return f.stranger }, content: invalid, wantErr: ErrNotFound},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f := newFixture(t)
			actor, baseSeq := f.author, f.recipe.ServerSeq
			if tt.actor != nil {
				actor = tt.actor(f)
			}
			if tt.baseSeq != nil {
				baseSeq = tt.baseSeq(f)
			}
			before := f.stored(t)

			rec, err := f.svc.Replace(context.Background(), actor, f.recipe.ID, baseSeq, tt.content)

			if tt.wantErr != nil {
				if !errors.Is(err, tt.wantErr) {
					t.Fatalf("Replace() error = %v, want %v", err, tt.wantErr)
				}
				if got := f.stored(t); got.seq != before.seq || got.content.Title != before.content.Title ||
					len(got.content.Ingredients) != len(before.content.Ingredients) {
					t.Errorf("refused Replace() changed the recipe: %+v, want %+v", got, before)
				}
				return
			}
			if err != nil {
				t.Fatalf("Replace() error = %v", err)
			}
			if rec.Title != "Crêpes" || len(rec.Ingredients) != 2 {
				t.Errorf("Replace() = %+v, want the cleaned new content", rec.Content)
			}
			if rec.ServerSeq <= before.seq {
				t.Errorf("ServerSeq = %d, want more than %d", rec.ServerSeq, before.seq)
			}
		})
	}
}

// TestService_Replace_deletedMeanwhile: deleted between the author check and
// the update, the recipe is gone, not outdated, so the client gets 404 and
// not the conflict dialog.
func TestService_Replace_deletedMeanwhile(t *testing.T) {
	f := newFixture(t)
	f.repo.deleteAfterAuthorCheck = true

	_, err := f.svc.Replace(context.Background(), f.author, f.recipe.ID, f.recipe.ServerSeq, validContent())
	if !errors.Is(err, ErrNotFound) {
		t.Fatalf("Replace() error = %v, want %v", err, ErrNotFound)
	}
}

func TestService_Replace_rollsBack(t *testing.T) {
	f := newFixture(t)
	before := f.stored(t)
	f.repo.failIngredients = true

	_, err := f.svc.Replace(context.Background(), f.author, f.recipe.ID, f.recipe.ServerSeq, validContent())
	if !errors.Is(err, errRepo) {
		t.Fatalf("Replace() error = %v, want %v", err, errRepo)
	}
	if got := f.stored(t); got.seq != before.seq || got.content.Title != before.content.Title {
		t.Errorf("failed Replace() changed the recipe: %+v, want %+v", got, before)
	}
}

func TestService_Delete(t *testing.T) {
	tests := []struct {
		name         string
		actor        func(f fixture) uuid.UUID
		deleteMisses bool
		wantErr      error
	}{
		{name: "author", actor: func(f fixture) uuid.UUID { return f.author }},
		{name: "reader", actor: func(f fixture) uuid.UUID { return f.reader }, wantErr: ErrForbidden},
		{name: "stranger", actor: func(f fixture) uuid.UUID { return f.stranger }, wantErr: ErrNotFound},
		{name: "author, deleted at the same moment", actor: func(f fixture) uuid.UUID { return f.author }, deleteMisses: true, wantErr: ErrNotFound},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f := newFixture(t)
			f.repo.deleteMisses = tt.deleteMisses

			err := f.svc.Delete(context.Background(), tt.actor(f), f.recipe.ID)

			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("Delete() error = %v, want %v", err, tt.wantErr)
			}
			_, stillThere := f.repo.recipes[f.recipe.ID]
			if want := tt.wantErr != nil; stillThere != want {
				t.Errorf("recipe still stored = %t, want %t", stillThere, want)
			}
		})
	}
}

func TestService_Create_copy(t *testing.T) {
	f := newFixture(t)
	rec, created, err := f.svc.Create(context.Background(), f.reader, NewRecipe{CopiedFromID: f.recipe.ID, Content: validContent()})
	if err != nil || !created {
		t.Fatalf("Create() = created %t, error %v", created, err)
	}
	// Which originals keep the link is the rule of InsertRecipe, tested
	// against PostgreSQL; the service only passes the ID on.
	if got := f.repo.recipes[rec.ID].copiedFrom; got != f.recipe.ID {
		t.Errorf("copiedFrom passed to Insert = %v, want %v", got, f.recipe.ID)
	}
}

// TestService_Create_copyOfDeletedOriginal: if the original is deleted while
// the copy is inserted, the copy is still stored, without its link.
func TestService_Create_copyOfDeletedOriginal(t *testing.T) {
	f := newFixture(t)
	f.repo.originalGone = true
	before := len(f.repo.recipes)

	rec, created, err := f.svc.Create(context.Background(), f.reader, NewRecipe{CopiedFromID: f.recipe.ID, Content: validContent()})

	if err != nil || !created {
		t.Fatalf("Create() = created %t, error %v; want created", created, err)
	}
	if got := f.repo.recipes[rec.ID].copiedFrom; got != uuid.Nil {
		t.Errorf("copiedFrom passed to the second Insert = %v, want none", got)
	}
	if got := len(f.repo.recipes); got != before+1 {
		t.Errorf("%d recipes stored, want %d", got, before+1)
	}
}

// fakeCopier stands for ImageService: it answers files or err and counts.
type fakeCopier struct {
	files CopiedFiles
	err   error
	calls int
}

func (c *fakeCopier) CopyFiles(context.Context, uuid.UUID, uuid.UUID, uuid.UUID) (CopiedFiles, error) {
	c.calls++
	return c.files, c.err
}

// TestService_Create_copyImage: the recipe is stored whatever happens to the
// image. How the image itself is copied is tested against PostgreSQL and a
// real folder (TestCopyImage).
func TestService_Create_copyImage(t *testing.T) {
	img := &CopyImage{ID: uuid.New(), OriginalID: uuid.New(), Crop: Crop{FocusX: 0.5, FocusY: 0.5, Zoom: 1}}
	files := CopiedFiles{Original: uuid.New(), Copy: uuid.New()}

	for name, tc := range map[string]struct {
		img          *CopyImage
		noOriginal   bool
		copyErr      error
		originalGone bool
		wantCalls    int
		wantCopied   bool
	}{
		"copied":                              {img: img, wantCalls: 1, wantCopied: true},
		"not asked for":                       {},
		"without an original it is ignored":   {img: img, noOriginal: true},
		"the original has another image":      {img: img, copyErr: ErrImageNotFound, wantCalls: 1},
		"no space":                            {img: img, copyErr: ErrImageNoSpace, wantCalls: 1},
		"writing the files fails":             {img: img, copyErr: errors.New("disk broken"), wantCalls: 1},
		"original deleted during the request": {img: img, originalGone: true, wantCalls: 1},
	} {
		t.Run(name, func(t *testing.T) {
			f := newFixture(t)
			copier := &fakeCopier{files: files, err: tc.copyErr}
			f.repo.originalGone = tc.originalGone
			in := NewRecipe{ID: uuid.New(), CopiedFromID: f.recipe.ID, CopyImage: tc.img, Content: validContent()}
			if tc.noOriginal {
				in.CopiedFromID = uuid.Nil
			}

			_, created, err := NewService(f.repo, copier).Create(context.Background(), f.reader, in)

			if err != nil || !created {
				t.Fatalf("Create() = created %t, error %v; want created", created, err)
			}
			if copier.calls != tc.wantCalls {
				t.Errorf("files copied %d times, want %d", copier.calls, tc.wantCalls)
			}
			var want []imageCopy
			if tc.wantCopied {
				want = []imageCopy{{in.ID, f.recipe.ID, *img, files}}
			}
			if !slices.Equal(f.repo.imageCopies, want) {
				t.Errorf("InsertImageCopy calls = %+v, want %+v", f.repo.imageCopies, want)
			}
		})
	}

	t.Run("a repeated create copies nothing", func(t *testing.T) {
		f := newFixture(t)
		copier := &fakeCopier{files: files}
		svc := NewService(f.repo, copier)
		in := NewRecipe{ID: uuid.New(), CopiedFromID: f.recipe.ID, CopyImage: img, Content: validContent()}
		for i, want := range []bool{true, false} {
			if _, created, err := svc.Create(context.Background(), f.reader, in); err != nil || created != want {
				t.Errorf("Create() %d = created %t, error %v; want created %t", i+1, created, err, want)
			}
		}
		if copier.calls != 1 || len(f.repo.imageCopies) != 1 {
			t.Errorf("%d copies of files, %d rows; want one each", copier.calls, len(f.repo.imageCopies))
		}
	})

	t.Run("an invalid crop stores nothing", func(t *testing.T) {
		f := newFixture(t)
		before := len(f.repo.recipes)
		bad := *img
		bad.Crop.Zoom = math.NaN()
		_, _, err := f.svc.Create(context.Background(), f.reader, NewRecipe{CopiedFromID: f.recipe.ID, CopyImage: &bad, Content: validContent()})
		if !errors.Is(err, ErrImageInvalid) || len(f.repo.recipes) != before {
			t.Errorf("Create() error = %v with %d new recipes; want %v and none", err, len(f.repo.recipes)-before, ErrImageInvalid)
		}
	})
}

// storeRecipes stores n recipes of author directly in the fake, each
// readable by reader, and returns their IDs.
func storeRecipes(repo *fakeRepo, author, reader uuid.UUID, n int) []uuid.UUID {
	ids := make([]uuid.UUID, n)
	for i := range ids {
		ids[i] = uuid.New()
		repo.recipes[ids[i]] = fakeRecipe{author: author, content: validContent()}
		repo.readers[ids[i]] = map[uuid.UUID]bool{reader: true}
	}
	return ids
}

func TestService_GetMany(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	more := storeRecipes(f.repo, f.author, f.reader, MaxRecipesPerFetch)

	t.Run("refuses no IDs and too many different IDs", func(t *testing.T) {
		tooMany := append(slices.Clone(more), f.recipe.ID)
		for name, ids := range map[string][]uuid.UUID{"nil": nil, "empty": {}, "51 different": tooMany} {
			if _, err := f.svc.GetMany(ctx, f.reader, ids); !errors.Is(err, ErrInvalidIDs) {
				t.Errorf("%s: GetMany() error = %v, want %v", name, err, ErrInvalidIDs)
			}
		}
	})

	t.Run("counts duplicates once and orders by ID", func(t *testing.T) {
		// 50 different IDs and 10 duplicates: 60 entries, still allowed.
		ids := append(slices.Clone(more), more[:10]...)
		got, err := f.svc.GetMany(ctx, f.reader, ids)
		if err != nil {
			t.Fatalf("GetMany() error = %v", err)
		}
		gotIDs := make([]uuid.UUID, len(got))
		for i, rec := range got {
			gotIDs[i] = rec.ID
		}
		want := slices.Clone(more)
		slices.SortFunc(want, func(a, b uuid.UUID) int { return bytes.Compare(a[:], b[:]) })
		if !slices.Equal(gotIDs, want) {
			t.Errorf("GetMany() returned %d recipes, want the 50 different ones in ID order", len(got))
		}
		if len(ids) != MaxRecipesPerFetch+10 || ids[0] != more[0] {
			t.Errorf("GetMany() changed the caller's slice")
		}
	})

	t.Run("leaves out unknown and unreadable recipes without an error", func(t *testing.T) {
		got, err := f.svc.GetMany(ctx, f.stranger, []uuid.UUID{f.recipe.ID, uuid.New()})
		if err != nil {
			t.Fatalf("GetMany() error = %v", err)
		}
		if got == nil || len(got) != 0 {
			t.Errorf("GetMany() = %v, want an empty, non-nil list", got)
		}
	})

	t.Run("passes repository failures on", func(t *testing.T) {
		f.repo.failGet = errRepo
		defer func() { f.repo.failGet = nil }()
		if _, err := f.svc.GetMany(ctx, f.reader, []uuid.UUID{f.recipe.ID}); !errors.Is(err, errRepo) {
			t.Errorf("GetMany() error = %v, want %v", err, errRepo)
		}
	})
}

func TestService_Save(t *testing.T) {
	ctx := context.Background()

	t.Run("saves a readable recipe of someone else, once", func(t *testing.T) {
		f := newFixture(t)
		for range 2 {
			if err := f.svc.Save(ctx, f.reader, f.recipe.ID); err != nil {
				t.Fatalf("Save() error = %v", err)
			}
		}
		if len(f.repo.saves) != 1 || !f.repo.saves[saveKey{f.reader, f.recipe.ID}] {
			t.Errorf("saves = %v, want the reader's one save", f.repo.saves)
		}
	})

	t.Run("refuses the actor's own and unreadable recipes", func(t *testing.T) {
		f := newFixture(t)
		for _, tt := range []struct {
			name  string
			actor uuid.UUID
			id    uuid.UUID
			want  error
		}{
			{"own recipe", f.author, f.recipe.ID, ErrSaveOwn},
			{"unreadable", f.stranger, f.recipe.ID, ErrNotFound},
			{"unknown", f.reader, uuid.New(), ErrNotFound},
		} {
			if err := f.svc.Save(ctx, tt.actor, tt.id); !errors.Is(err, tt.want) {
				t.Errorf("%s: Save() error = %v, want %v", tt.name, err, tt.want)
			}
		}
		if len(f.repo.saves) != 0 {
			t.Errorf("saves = %v, want none", f.repo.saves)
		}
	})

	t.Run("a recipe deleted after the check is ErrNotFound", func(t *testing.T) {
		f := newFixture(t)
		f.repo.deleteAfterAuthorCheck = true
		if err := f.svc.Save(ctx, f.reader, f.recipe.ID); !errors.Is(err, ErrNotFound) {
			t.Errorf("Save() error = %v, want %v", err, ErrNotFound)
		}
	})

	t.Run("limit", func(t *testing.T) {
		f := newFixture(t)
		saved := storeRecipes(f.repo, f.author, f.reader, MaxSavesPerUser)
		for _, id := range saved {
			f.repo.saves[saveKey{f.reader, id}] = true
		}

		if err := f.svc.Save(ctx, f.reader, f.recipe.ID); !errors.Is(err, ErrTooManySaves) {
			t.Errorf("Save() beyond the limit error = %v, want %v", err, ErrTooManySaves)
		}
		if f.repo.saves[saveKey{f.reader, f.recipe.ID}] || len(f.repo.saves) != MaxSavesPerUser {
			t.Errorf("the refused save was stored")
		}
		if err := f.svc.Save(ctx, f.reader, saved[0]); err != nil {
			t.Errorf("Save() of an already saved recipe at the limit error = %v, want nil", err)
		}

		// A save the reader can no longer read does not count.
		delete(f.repo.readers, saved[0])
		if err := f.svc.Save(ctx, f.reader, f.recipe.ID); err != nil {
			t.Errorf("Save() with one unreadable save error = %v, want nil", err)
		}
	})
}

func TestService_Unsave(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	if err := f.svc.Save(ctx, f.reader, f.recipe.ID); err != nil {
		t.Fatalf("Save() error = %v", err)
	}

	// Twice, an unknown recipe, and one the stranger may not read: never
	// an error.
	for _, c := range []struct{ actor, id uuid.UUID }{
		{f.reader, f.recipe.ID}, {f.reader, f.recipe.ID}, {f.reader, uuid.New()}, {f.stranger, f.recipe.ID},
	} {
		if err := f.svc.Unsave(ctx, c.actor, c.id); err != nil {
			t.Errorf("Unsave() error = %v, want nil", err)
		}
	}
	if len(f.repo.saves) != 0 {
		t.Errorf("saves = %v, want none", f.repo.saves)
	}
}

func TestService_Collection(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)

	got, err := f.svc.Collection(ctx, f.stranger)
	if err != nil || got == nil || len(got) != 0 {
		t.Errorf("Collection() of a user without recipes = %v, %v; want an empty, non-nil list", got, err)
	}

	if err := f.svc.Save(ctx, f.reader, f.recipe.ID); err != nil {
		t.Fatalf("Save() error = %v", err)
	}
	got, err = f.svc.Collection(ctx, f.reader)
	want := []Relation{RelationSaved, RelationHousehold}
	if err != nil || len(got) != 1 || !slices.Equal(got[0].Relations, want) || !got[0].Saved {
		t.Errorf("Collection() after Save() = %+v, %v; want the recipe with %v", got, err, want)
	}

	f.repo.failGet = errRepo
	if _, err := f.svc.Collection(ctx, f.reader); !errors.Is(err, errRepo) {
		t.Errorf("Collection() error = %v, want %v", err, errRepo)
	}
}

func TestRelationsOf(t *testing.T) {
	tests := []struct {
		mine, saved, household bool
		want                   []Relation
	}{
		{true, false, false, []Relation{RelationMine}},
		{false, true, false, []Relation{RelationSaved}},
		{false, false, true, []Relation{RelationHousehold}},
		{false, true, true, []Relation{RelationSaved, RelationHousehold}},
		{true, true, true, []Relation{RelationMine, RelationSaved, RelationHousehold}},
	}
	for _, tt := range tests {
		if got := relationsOf(tt.mine, tt.saved, tt.household); !slices.Equal(got, tt.want) {
			t.Errorf("relationsOf(%t, %t, %t) = %v, want %v", tt.mine, tt.saved, tt.household, got, tt.want)
		}
	}
}
