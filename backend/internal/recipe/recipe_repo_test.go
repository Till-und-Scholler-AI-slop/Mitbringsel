package recipe_test

import (
	"bytes"
	"context"
	"errors"
	"reflect"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/recipe"
)

const (
	// lockWaitCheck is how long the first transaction holds its row lock,
	// so the second one really waits for it. Not an assertion: the outcome
	// is the same if the second one comes late.
	lockWaitCheck = 100 * time.Millisecond
	// txTimeout stops the test if a transaction never finishes.
	txTimeout = 10 * time.Second
)

func intPtr(n int) *int           { return &n }
func floatPtr(f float64) *float64 { return &f }

// fullContent sets every field, already in the form normalizeContent
// returns, so it must come back from the database exactly as it is.
func fullContent() recipe.Content {
	course, difficulty, cuisine := recipe.CourseMain, recipe.DifficultyMedium, recipe.CuisineItalian
	gram, pinch := recipe.IngredientUnitGram, recipe.IngredientUnitPinch
	return recipe.Content{
		Title:           "Pasta al limone",
		Servings:        2,
		Visibility:      recipe.VisibilityHouseholds,
		Description:     ptr("Schnell und frisch."),
		SourceURL:       ptr("https://example.com/pasta"),
		DurationMinutes: intPtr(25),
		Course:          &course,
		Difficulty:      &difficulty,
		Cuisine:         &cuisine,
		Diets:           []recipe.Diet{recipe.DietVegetarian},
		Seasons:         []recipe.Season{recipe.SeasonSpring, recipe.SeasonSummer},
		Steps:           []string{"Nudeln kochen", "Zitrone reiben"},
		Ingredients: []recipe.Ingredient{
			{Name: "Spaghetti", Quantity: floatPtr(250), Unit: &gram, Section: ptr("Pasta"), Step: intPtr(1)},
			{Name: "Zitrone", Quantity: floatPtr(0.5), Note: ptr("unbehandelt"), Step: intPtr(2)},
			{Name: "Salz", Quantity: floatPtr(1), Unit: &pinch, Optional: true},
		},
	}
}

// minimalContent leaves every optional field empty.
func minimalContent() recipe.Content {
	return recipe.Content{
		Title: "Toast", Servings: 1, Visibility: recipe.VisibilityPrivate,
		Diets: []recipe.Diet{}, Seasons: []recipe.Season{}, Steps: []string{}, Ingredients: []recipe.Ingredient{},
	}
}

// insert stores a recipe with its ingredients, as the service does.
func insert(t *testing.T, repo *recipe.PostgresRepository, id, author uuid.UUID, c recipe.Content) {
	t.Helper()
	err := repo.InTx(context.Background(), func(tx recipe.Repository) error {
		if err := tx.Insert(context.Background(), id, author, uuid.Nil, c); err != nil {
			return err
		}
		return tx.ReplaceIngredients(context.Background(), id, c.Ingredients)
	})
	if err != nil {
		t.Fatalf("insert recipe: %v", err)
	}
}

func get(t *testing.T, repo *recipe.PostgresRepository, viewer, id uuid.UUID) recipe.Recipe {
	t.Helper()
	rec, err := repo.GetReadable(context.Background(), viewer, id)
	if err != nil {
		t.Fatalf("GetReadable() error = %v", err)
	}
	return rec
}

func exec(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), sql, args...); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
}

func TestPostgresRepository(t *testing.T) {
	pool := dbtest.NewPool(t)
	repo := recipe.NewPostgresRepository(pool)
	ctx := context.Background()

	author := newUser(t, pool, "author")
	exec(t, pool, `UPDATE users SET locale = 'en', avatar_url = 'https://example.com/a.png' WHERE id = $1`, author)
	other := newUser(t, pool, "other")

	t.Run("round trip of every field, language from the profile", func(t *testing.T) {
		id := uuid.Must(uuid.NewV7())
		insert(t, repo, id, author, fullContent())

		got := get(t, repo, author, id)
		if !reflect.DeepEqual(got.Content, fullContent()) {
			t.Errorf("Content =\n%+v\nwant\n%+v", got.Content, fullContent())
		}
		if got.ID != id || got.Locale != "en" || got.Saved || got.CopiedFrom != nil {
			t.Errorf("ID %v, Locale %q, Saved %t, CopiedFrom %v; want %v, en, false, nil", got.ID, got.Locale, got.Saved, got.CopiedFrom, id)
		}
		if got.Author.ID != author || got.Author.DisplayName != "author" ||
			got.Author.AvatarURL == nil || *got.Author.AvatarURL != "https://example.com/a.png" {
			t.Errorf("Author = %+v, want the author's profile", got.Author)
		}
		if got.ServerSeq == 0 || got.CreatedAt.IsZero() || !got.UpdatedAt.Equal(got.CreatedAt) {
			t.Errorf("ServerSeq %d, CreatedAt %v, UpdatedAt %v", got.ServerSeq, got.CreatedAt, got.UpdatedAt)
		}
	})

	t.Run("empty fields come back as nil and empty lists, never nil lists", func(t *testing.T) {
		id := uuid.Must(uuid.NewV7())
		insert(t, repo, id, author, minimalContent())

		got := get(t, repo, author, id)
		if !reflect.DeepEqual(got.Content, minimalContent()) {
			t.Errorf("Content = %+v, want %+v", got.Content, minimalContent())
		}
		if got.Diets == nil || got.Seasons == nil || got.Steps == nil || got.Ingredients == nil {
			t.Errorf("a list is nil: %+v", got.Content)
		}
	})

	t.Run("the same ID twice is ErrIDTaken, whoever sends it", func(t *testing.T) {
		id := uuid.Must(uuid.NewV7())
		insert(t, repo, id, author, minimalContent())
		for _, who := range []uuid.UUID{author, other} {
			if err := repo.Insert(ctx, id, who, uuid.Nil, fullContent()); !errors.Is(err, recipe.ErrIDTaken) {
				t.Errorf("Insert() error = %v, want %v", err, recipe.ErrIDTaken)
			}
		}
		if got := get(t, repo, author, id); got.Title != minimalContent().Title {
			t.Errorf("Title = %q, the first recipe was changed", got.Title)
		}
	})

	t.Run("AuthorOf", func(t *testing.T) {
		id := uuid.Must(uuid.NewV7())
		insert(t, repo, id, author, minimalContent())
		if got, err := repo.AuthorOf(ctx, id); err != nil || got != author {
			t.Errorf("AuthorOf() = %v, %v; want %v", got, err, author)
		}
		if _, err := repo.AuthorOf(ctx, uuid.New()); !errors.Is(err, recipe.ErrNotFound) {
			t.Errorf("AuthorOf() of an unknown ID error = %v, want %v", err, recipe.ErrNotFound)
		}
	})

	t.Run("ReadableAuthorOf applies the read rule", func(t *testing.T) {
		id := uuid.Must(uuid.NewV7())
		insert(t, repo, id, author, minimalContent())
		if got, err := repo.ReadableAuthorOf(ctx, author, id); err != nil || got != author {
			t.Errorf("ReadableAuthorOf() by the author = %v, %v; want %v", got, err, author)
		}
		if _, err := repo.ReadableAuthorOf(ctx, other, id); !errors.Is(err, recipe.ErrNotFound) {
			t.Errorf("private recipe of someone else: error = %v, want %v", err, recipe.ErrNotFound)
		}
		if _, err := repo.ReadableAuthorOf(ctx, author, uuid.New()); !errors.Is(err, recipe.ErrNotFound) {
			t.Errorf("unknown ID: error = %v, want %v", err, recipe.ErrNotFound)
		}
	})

	t.Run("GetReadable of an unreadable or unknown recipe is ErrNotFound", func(t *testing.T) {
		id := uuid.Must(uuid.NewV7())
		insert(t, repo, id, author, minimalContent())
		if _, err := repo.GetReadable(ctx, other, id); !errors.Is(err, recipe.ErrNotFound) {
			t.Errorf("private recipe of someone else: error = %v, want %v", err, recipe.ErrNotFound)
		}
		if _, err := repo.GetReadable(ctx, author, uuid.New()); !errors.Is(err, recipe.ErrNotFound) {
			t.Errorf("unknown ID: error = %v, want %v", err, recipe.ErrNotFound)
		}
	})

	t.Run("replace swaps the content and all ingredients and draws a new seq", func(t *testing.T) {
		id := uuid.Must(uuid.NewV7())
		insert(t, repo, id, author, fullContent())
		before := get(t, repo, author, id)

		next := minimalContent()
		next.Title = "Pasta, einfacher"
		next.Ingredients = []recipe.Ingredient{{Name: "Nudeln"}}
		for name, args := range map[string]struct {
			author uuid.UUID
			seq    int64
		}{
			"other author": {other, before.ServerSeq},
			"outdated seq": {author, before.ServerSeq - 1},
		} {
			if ok, err := repo.UpdateIfCurrent(ctx, id, args.author, args.seq, next); err != nil || ok {
				t.Errorf("%s: UpdateIfCurrent() = %t, %v; want false", name, ok, err)
			}
		}
		if got := get(t, repo, author, id); got.ServerSeq != before.ServerSeq || got.Title != before.Title {
			t.Fatalf("a refused update changed the recipe")
		}

		err := repo.InTx(ctx, func(tx recipe.Repository) error {
			ok, err := tx.UpdateIfCurrent(ctx, id, author, before.ServerSeq, next)
			if err != nil || !ok {
				t.Errorf("UpdateIfCurrent() = %t, %v; want true", ok, err)
			}
			return tx.ReplaceIngredients(ctx, id, next.Ingredients)
		})
		if err != nil {
			t.Fatalf("replace: %v", err)
		}
		got := get(t, repo, author, id)
		if !reflect.DeepEqual(got.Content, next) {
			t.Errorf("Content = %+v, want %+v", got.Content, next)
		}
		if got.ServerSeq <= before.ServerSeq || !got.UpdatedAt.After(before.UpdatedAt) ||
			!got.CreatedAt.Equal(before.CreatedAt) || got.Locale != before.Locale {
			t.Errorf("seq %d→%d, updated %v→%v, created %v→%v", before.ServerSeq, got.ServerSeq,
				before.UpdatedAt, got.UpdatedAt, before.CreatedAt, got.CreatedAt)
		}
	})

	t.Run("two replaces from the same seq: exactly one wins", func(t *testing.T) {
		id := uuid.Must(uuid.NewV7())
		insert(t, repo, id, author, minimalContent())
		base := get(t, repo, author, id).ServerSeq

		updated := make(chan struct{})
		release := make(chan struct{})
		// Released on every way out, so an open transaction never blocks the
		// end of the test.
		releaseFirst := sync.OnceFunc(func() { close(release) })
		defer releaseFirst()

		type result struct {
			ok  bool
			err error
		}
		update := func(title string, hold bool) result {
			var res result
			c := minimalContent()
			c.Title = title
			res.err = repo.InTx(ctx, func(tx recipe.Repository) error {
				var err error
				res.ok, err = tx.UpdateIfCurrent(ctx, id, author, base, c)
				if hold {
					close(updated)
					<-release
				}
				return err
			})
			return res
		}
		first, second := make(chan result, 1), make(chan result, 1)
		go func() { first <- update("Erster", true) }()
		// If the first transaction fails before its update, updated is never
		// closed: stop with its error instead of waiting forever.
		select {
		case <-updated:
		case r := <-first:
			t.Fatalf("first transaction ended before its update: ok %t, error %v", r.ok, r.err)
		case <-time.After(txTimeout):
			t.Fatalf("the first transaction did not reach its update")
		}
		go func() { second <- update("Zweiter", false) }()
		time.Sleep(lockWaitCheck)
		releaseFirst()

		var results []result
		for _, ch := range []chan result{first, second} {
			select {
			case r := <-ch:
				results = append(results, r)
			case <-time.After(txTimeout):
				t.Fatalf("a transaction did not finish")
			}
		}
		if results[0].err != nil || results[1].err != nil {
			t.Fatalf("errors: %v, %v", results[0].err, results[1].err)
		}
		if !results[0].ok || results[1].ok {
			t.Errorf("first won %t, second won %t; want only the first", results[0].ok, results[1].ok)
		}
		if got := get(t, repo, author, id); got.Title != "Erster" {
			t.Errorf("Title = %q, want the first save", got.Title)
		}
	})

	t.Run("an update of a deleted recipe changes nothing, and AuthorOf then says so", func(t *testing.T) {
		id := uuid.Must(uuid.NewV7())
		insert(t, repo, id, author, minimalContent())
		seq := get(t, repo, author, id).ServerSeq
		exec(t, pool, `DELETE FROM recipes WHERE id = $1`, id)

		// The same two calls in one transaction as in Service.Replace.
		err := repo.InTx(ctx, func(tx recipe.Repository) error {
			if ok, err := tx.UpdateIfCurrent(ctx, id, author, seq, minimalContent()); err != nil || ok {
				t.Errorf("UpdateIfCurrent() = %t, %v; want false", ok, err)
			}
			if _, err := tx.AuthorOf(ctx, id); !errors.Is(err, recipe.ErrNotFound) {
				t.Errorf("AuthorOf() error = %v, want %v", err, recipe.ErrNotFound)
			}
			return nil
		})
		if err != nil {
			t.Fatalf("InTx() error = %v", err)
		}
	})

	t.Run("delete removes only the author's recipe, with its ingredients", func(t *testing.T) {
		id := uuid.Must(uuid.NewV7())
		insert(t, repo, id, author, fullContent())
		if ok, err := repo.Delete(ctx, id, other); err != nil || ok {
			t.Errorf("Delete() by another user = %t, %v; want false", ok, err)
		}
		if ok, err := repo.Delete(ctx, id, author); err != nil || !ok {
			t.Errorf("Delete() by the author = %t, %v; want true", ok, err)
		}
		if ok, err := repo.Delete(ctx, id, author); err != nil || ok {
			t.Errorf("second Delete() = %t, %v; want false", ok, err)
		}
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM recipe_ingredients WHERE recipe_id = $1`, id).Scan(&n); err != nil || n != 0 {
			t.Errorf("%d ingredients left (error %v), want 0", n, err)
		}
	})
}

// TestPostgresRepository_savedAndCopiedFrom: both are read for the viewer,
// and the original of a copy only shows while the viewer may read it.
func TestPostgresRepository_savedAndCopiedFrom(t *testing.T) {
	pool := dbtest.NewPool(t)
	repo := recipe.NewPostgresRepository(pool)

	author := newUser(t, pool, "author")
	mate := newUser(t, pool, "mate")
	stranger := newUser(t, pool, "stranger")
	newGroup(t, pool, "WG", author, mate)

	original := newRecipe(t, pool, author, "households", false)
	// The mate copies the original into a recipe of their own that the
	// stranger can read too.
	cp := newRecipe(t, pool, mate, "public", false)
	exec(t, pool, `UPDATE recipes SET copied_from_id = $1 WHERE id = $2`, original, cp)
	exec(t, pool, `INSERT INTO recipe_saves (user_id, recipe_id) VALUES ($1, $2)`, stranger, cp)

	if got := get(t, repo, stranger, cp); !got.Saved {
		t.Errorf("Saved for the one who saved it = false, want true")
	}
	if got := get(t, repo, mate, cp); got.Saved {
		t.Errorf("Saved for someone else = true, want false")
	}

	want := &recipe.Origin{RecipeID: original, AuthorName: "author"}
	if got := get(t, repo, mate, cp); !reflect.DeepEqual(got.CopiedFrom, want) {
		t.Errorf("CopiedFrom for a reader of the original = %+v, want %+v", got.CopiedFrom, want)
	}
	if got := get(t, repo, stranger, cp); got.CopiedFrom != nil {
		t.Errorf("CopiedFrom for someone who may not read the original = %+v, want nil", got.CopiedFrom)
	}

	exec(t, pool, `UPDATE recipes SET visibility = 'private' WHERE id = $1`, original)
	if got := get(t, repo, mate, cp); got.CopiedFrom != nil {
		t.Errorf("CopiedFrom of a now private original = %+v, want nil", got.CopiedFrom)
	}

	// Public, the original shows to everyone; hidden by the operator, only
	// its author may read it, so the JOIN must apply the whole rule.
	exec(t, pool, `UPDATE recipes SET visibility = 'public' WHERE id = $1`, original)
	if got := get(t, repo, stranger, cp); !reflect.DeepEqual(got.CopiedFrom, want) {
		t.Errorf("CopiedFrom of a public original = %+v, want %+v", got.CopiedFrom, want)
	}
	exec(t, pool, `UPDATE recipes SET hidden_at = now() WHERE id = $1`, original)
	for _, viewer := range []uuid.UUID{mate, stranger} {
		if got := get(t, repo, viewer, cp); got.CopiedFrom != nil {
			t.Errorf("CopiedFrom of a hidden original = %+v, want nil", got.CopiedFrom)
		}
	}

	exec(t, pool, `DELETE FROM recipes WHERE id = $1`, original)
	for _, viewer := range []uuid.UUID{author, mate, stranger} {
		if got := get(t, repo, viewer, cp); got.CopiedFrom != nil {
			t.Errorf("CopiedFrom of a deleted original = %+v, want nil", got.CopiedFrom)
		}
	}
}

// TestPostgresRepository_getManyReadable: each recipe gets its own
// ingredients, unreadable and unknown IDs are left out, the order is by ID.
func TestPostgresRepository_getManyReadable(t *testing.T) {
	pool := dbtest.NewPool(t)
	repo := recipe.NewPostgresRepository(pool)
	ctx := context.Background()

	author := newUser(t, pool, "author")
	other := newUser(t, pool, "other")
	a, b := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	insert(t, repo, a, author, fullContent())
	second := fullContent()
	second.Title = "Zweites"
	second.Ingredients = []recipe.Ingredient{{Name: "Reis"}, {Name: "Wasser"}}
	insert(t, repo, b, author, second)
	notReadable := newRecipe(t, pool, other, "private", false)

	// b first and a twice: the repository does not sort or dedupe the input,
	// the query does both.
	got, err := repo.GetManyReadable(ctx, author, []uuid.UUID{b, notReadable, uuid.New(), a, a})
	if err != nil {
		t.Fatalf("GetManyReadable() error = %v", err)
	}
	if len(got) != 2 || got[0].ID != a || got[1].ID != b {
		t.Fatalf("GetManyReadable() = %d recipes, want a and b in ID order", len(got))
	}
	if !reflect.DeepEqual(got[0].Content, fullContent()) || !reflect.DeepEqual(got[1].Content, second) {
		t.Errorf("contents =\n%+v\n%+v\nwant each with its own ingredients", got[0].Content, got[1].Content)
	}

	got, err = repo.GetManyReadable(ctx, other, []uuid.UUID{a, b})
	if err != nil || got == nil || len(got) != 0 {
		t.Errorf("GetManyReadable() of unreadable recipes = %v, %v; want an empty, non-nil list", got, err)
	}
}

// TestPostgresRepository_insertCopy: InsertRecipe stores the link only to a
// recipe the author may read and did not write.
func TestPostgresRepository_insertCopy(t *testing.T) {
	pool := dbtest.NewPool(t)
	repo := recipe.NewPostgresRepository(pool)
	ctx := context.Background()

	author := newUser(t, pool, "author")
	mate := newUser(t, pool, "mate")
	stranger := newUser(t, pool, "stranger")
	newGroup(t, pool, "WG", author, mate)
	shared := newRecipe(t, pool, mate, "households", false)
	strangers := newRecipe(t, pool, stranger, "private", false)
	own := newRecipe(t, pool, author, "private", false)

	cases := []struct {
		name     string
		original uuid.UUID
		want     bool
	}{
		{"readable recipe of a mate", shared, true},
		{"private recipe of a stranger", strangers, false},
		{"unknown recipe", uuid.New(), false},
		{"no copy", uuid.Nil, false},
		{"own recipe: an independent duplicate", own, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			id := uuid.Must(uuid.NewV7())
			if err := repo.Insert(ctx, id, author, tc.original, minimalContent()); err != nil {
				t.Fatalf("Insert() error = %v", err)
			}
			var stored *uuid.UUID
			if err := pool.QueryRow(ctx, `SELECT copied_from_id FROM recipes WHERE id = $1`, id).Scan(&stored); err != nil {
				t.Fatalf("read copied_from_id: %v", err)
			}
			switch {
			case tc.want && (stored == nil || *stored != tc.original):
				t.Errorf("copied_from_id = %v, want %v", stored, tc.original)
			case !tc.want && stored != nil:
				t.Errorf("copied_from_id = %v, want NULL", *stored)
			}
		})
	}
}

// TestService_Create_copyWhileOriginalDeleted: the original is deleted in a
// transaction that is still open when the copy is inserted. The insert's
// snapshot still sees the original, so its foreign key check waits for the
// delete and fails after the commit. Create must then store the copy
// without its link instead of failing.
func TestService_Create_copyWhileOriginalDeleted(t *testing.T) {
	pool := dbtest.NewPool(t)
	svc := recipe.NewService(recipe.NewPostgresRepository(pool), nil)
	ctx := context.Background()

	author := newUser(t, pool, "author")
	mate := newUser(t, pool, "mate")
	newGroup(t, pool, "WG", author, mate)
	original := newRecipe(t, pool, author, "households", false)

	del, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer func() { _ = del.Rollback(ctx) }()
	if _, err := del.Exec(ctx, `DELETE FROM recipes WHERE id = $1`, original); err != nil {
		t.Fatalf("delete original: %v", err)
	}

	type result struct {
		rec     recipe.Recipe
		created bool
		err     error
	}
	done := make(chan result, 1)
	go func() {
		rec, created, err := svc.Create(ctx, mate, recipe.NewRecipe{CopiedFromID: original, Content: minimalContent()})
		done <- result{rec, created, err}
	}()
	// The copy now waits for the delete's row lock; if it comes late, it no
	// longer sees the original and stores no link either.
	time.Sleep(lockWaitCheck)
	if err := del.Commit(ctx); err != nil {
		t.Fatalf("commit delete: %v", err)
	}

	select {
	case r := <-done:
		if r.err != nil || !r.created {
			t.Fatalf("Create() = created %t, error %v; want created", r.created, r.err)
		}
		if r.rec.CopiedFrom != nil {
			t.Errorf("CopiedFrom = %+v, want nil", *r.rec.CopiedFrom)
		}
	case <-time.After(txTimeout):
		t.Fatal("Create() did not finish")
	}
}

func TestPostgresRepository_saves(t *testing.T) {
	pool := dbtest.NewPool(t)
	repo := recipe.NewPostgresRepository(pool)
	ctx := context.Background()

	author := newUser(t, pool, "author")
	user := newUser(t, pool, "user")
	wg := newGroup(t, pool, "WG", author, user)
	shared := newRecipe(t, pool, author, "households", false)
	public := newRecipe(t, pool, author, "public", false)

	count := func() int {
		t.Helper()
		n, err := repo.CountReadableSaves(ctx, user)
		if err != nil {
			t.Fatalf("CountReadableSaves() error = %v", err)
		}
		return n
	}

	for _, id := range []uuid.UUID{shared, public} {
		if added, err := repo.AddSave(ctx, user, id); err != nil || !added {
			t.Fatalf("AddSave() = %t, %v; want true", added, err)
		}
	}
	if added, err := repo.AddSave(ctx, user, shared); err != nil || added {
		t.Errorf("second AddSave() = %t, %v; want false", added, err)
	}
	if _, err := repo.AddSave(ctx, user, uuid.New()); !errors.Is(err, recipe.ErrNotFound) {
		t.Errorf("AddSave() of an unknown recipe error = %v, want %v", err, recipe.ErrNotFound)
	}
	if got := get(t, repo, user, shared); !got.Saved {
		t.Errorf("Saved = false after AddSave()")
	}
	if n := count(); n != 2 {
		t.Errorf("CountReadableSaves() = %d, want 2", n)
	}

	// Leaving the household keeps the row, but it no longer counts.
	exec(t, pool, `DELETE FROM group_members WHERE group_id = $1 AND user_id = $2`, wg, user)
	if n := count(); n != 1 {
		t.Errorf("CountReadableSaves() after leaving = %d, want 1", n)
	}
	exec(t, pool, `UPDATE recipes SET hidden_at = now() WHERE id = $1`, public)
	if n := count(); n != 0 {
		t.Errorf("CountReadableSaves() with the public recipe hidden = %d, want 0", n)
	}

	// RemoveSave needs no read rule.
	for range 2 {
		if err := repo.RemoveSave(ctx, user, shared); err != nil {
			t.Errorf("RemoveSave() error = %v", err)
		}
	}
	var rows int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM recipe_saves WHERE user_id = $1`, user).Scan(&rows); err != nil || rows != 1 {
		t.Errorf("%d saves left (error %v), want the hidden public one", rows, err)
	}
}

// TestPostgresRepository_collection: who sees which recipe in their
// collection, and why.
func TestPostgresRepository_collection(t *testing.T) {
	pool := dbtest.NewPool(t)
	repo := recipe.NewPostgresRepository(pool)
	ctx := context.Background()

	me := newUser(t, pool, "me")
	mate := newUser(t, pool, "mate")
	familyMate := newUser(t, pool, "familyMate")
	stranger := newUser(t, pool, "stranger")
	newGroup(t, pool, "WG", me, mate)
	// A second household with me: the mates of all households count, each
	// recipe still once.
	newGroup(t, pool, "Familie", familyMate, me, mate)

	save := func(id uuid.UUID) {
		t.Helper()
		exec(t, pool, `INSERT INTO recipe_saves (user_id, recipe_id) VALUES ($1, $2)`, me, id)
	}
	var (
		mine          = newRecipe(t, pool, me, "private", false)
		mineHidden    = newRecipe(t, pool, me, "households", true)
		mates         = newRecipe(t, pool, mate, "households", false)
		matesSaved    = newRecipe(t, pool, mate, "households", false)
		matesPublic   = newRecipe(t, pool, familyMate, "public", false)
		matesPrivate  = newRecipe(t, pool, mate, "private", false)
		matesHidden   = newRecipe(t, pool, mate, "households", true)
		publicSaved   = newRecipe(t, pool, stranger, "public", false)
		publicUnsaved = newRecipe(t, pool, stranger, "public", false)
		nowPrivate    = newRecipe(t, pool, stranger, "public", false)
	)
	save(matesSaved)
	save(publicSaved)
	save(nowPrivate)
	exec(t, pool, `UPDATE recipes SET visibility = 'private' WHERE id = $1`, nowPrivate)

	got, err := repo.Collection(ctx, me)
	if err != nil {
		t.Fatalf("Collection() error = %v", err)
	}
	gotRelations := map[uuid.UUID][]recipe.Relation{}
	for _, s := range got {
		if _, dup := gotRelations[s.ID]; dup {
			t.Errorf("recipe %v is twice in the collection", s.ID)
		}
		gotRelations[s.ID] = s.Relations
		if s.Saved != slices.Contains(s.Relations, recipe.RelationSaved) {
			t.Errorf("recipe %v: Saved = %t, relations %v", s.ID, s.Saved, s.Relations)
		}
		if s.Saved != (s.SavedAt != nil) {
			t.Errorf("recipe %v: Saved = %t, SavedAt %v", s.ID, s.Saved, s.SavedAt)
		}
	}
	want := map[uuid.UUID][]recipe.Relation{
		mine:        {recipe.RelationMine},
		mineHidden:  {recipe.RelationMine},
		mates:       {recipe.RelationHousehold},
		matesSaved:  {recipe.RelationSaved, recipe.RelationHousehold},
		matesPublic: {recipe.RelationHousehold},
		publicSaved: {recipe.RelationSaved},
	}
	if !reflect.DeepEqual(gotRelations, want) {
		names := map[uuid.UUID]string{
			mine: "mine", mineHidden: "mineHidden", mates: "mates", matesSaved: "matesSaved",
			matesPublic: "matesPublic", matesPrivate: "matesPrivate", matesHidden: "matesHidden",
			publicSaved: "publicSaved", publicUnsaved: "publicUnsaved", nowPrivate: "nowPrivate",
		}
		for id, name := range names {
			if !reflect.DeepEqual(gotRelations[id], want[id]) {
				t.Errorf("%s: relations %v, want %v", name, gotRelations[id], want[id])
			}
		}
	}

	t.Run("newest first, ties by ID", func(t *testing.T) {
		for i := 1; i < len(got); i++ {
			a, b := got[i-1], got[i]
			if a.CreatedAt.Before(b.CreatedAt) ||
				(a.CreatedAt.Equal(b.CreatedAt) && bytes.Compare(a.ID[:], b.ID[:]) > 0) {
				t.Errorf("entry %d (%v, %v) before entry %d (%v, %v)", i-1, a.CreatedAt, a.ID, i, b.CreatedAt, b.ID)
			}
		}
	})

	t.Run("the same created_at: ordered by ID", func(t *testing.T) {
		// Each recipe above has its own now(), so there are no ties there.
		// These are inserted in descending ID order and then get the same
		// created_at, so only the ID can bring them into order.
		viewer := newUser(t, pool, "ties")
		ids := []uuid.UUID{uuid.New(), uuid.New(), uuid.New(), uuid.New()}
		slices.SortFunc(ids, func(a, b uuid.UUID) int { return bytes.Compare(b[:], a[:]) })
		for _, id := range ids {
			insert(t, repo, id, viewer, minimalContent())
		}
		exec(t, pool, `UPDATE recipes SET created_at = '2026-01-01T12:00:00Z' WHERE author_id = $1`, viewer)

		all, err := repo.Collection(ctx, viewer)
		if err != nil {
			t.Fatalf("Collection() error = %v", err)
		}
		gotIDs := make([]uuid.UUID, len(all))
		for i, s := range all {
			gotIDs[i] = s.ID
		}
		slices.Reverse(ids)
		if !slices.Equal(gotIDs, ids) {
			t.Errorf("order = %v, want by ID %v", gotIDs, ids)
		}
	})

	t.Run("every field, ingredient names in order, the author's current name", func(t *testing.T) {
		id := uuid.Must(uuid.NewV7())
		insert(t, repo, id, mate, fullContent())
		exec(t, pool, `UPDATE users SET display_name = 'Mate Neu', avatar_url = 'https://example.com/m.png' WHERE id = $1`, mate)
		full := get(t, repo, mate, id)

		all, err := repo.Collection(ctx, me)
		if err != nil {
			t.Fatalf("Collection() error = %v", err)
		}
		idx := slices.IndexFunc(all, func(s recipe.Summary) bool { return s.ID == id })
		if idx < 0 {
			t.Fatalf("the new recipe is not in the collection")
		}
		c := fullContent()
		names := make([]string, len(c.Ingredients))
		for i, ing := range c.Ingredients {
			names[i] = ing.Name
		}
		want := recipe.Summary{
			ID: id, ServerSeq: full.ServerSeq, Relations: []recipe.Relation{recipe.RelationHousehold},
			Author:     recipe.Author{ID: mate, DisplayName: "Mate Neu", AvatarURL: ptr("https://example.com/m.png")},
			Visibility: c.Visibility, Title: c.Title, Servings: c.Servings, DurationMinutes: c.DurationMinutes,
			Course: c.Course, Difficulty: c.Difficulty, Cuisine: c.Cuisine, Diets: c.Diets, Seasons: c.Seasons,
			IngredientNames: names, CreatedAt: full.CreatedAt, UpdatedAt: full.UpdatedAt,
		}
		if !reflect.DeepEqual(all[idx], want) {
			t.Errorf("Summary =\n%+v\nwant\n%+v", all[idx], want)
		}
	})

	t.Run("savedAt is the time of the viewer's own save", func(t *testing.T) {
		savedAt := time.Date(2026, 3, 4, 5, 6, 7, 0, time.UTC)
		exec(t, pool, `UPDATE recipe_saves SET created_at = $1 WHERE user_id = $2 AND recipe_id = $3`,
			savedAt, me, matesSaved)
		// A save by someone else does not show: mates stays unsaved for me,
		// and matesSaved keeps the time of my own save.
		exec(t, pool, `INSERT INTO recipe_saves (user_id, recipe_id, created_at) VALUES ($1, $2, $3)`,
			familyMate, mates, savedAt.Add(time.Hour))
		exec(t, pool, `INSERT INTO recipe_saves (user_id, recipe_id, created_at) VALUES ($1, $2, $3)`,
			familyMate, matesSaved, savedAt.Add(2*time.Hour))

		all, err := repo.Collection(ctx, me)
		if err != nil {
			t.Fatalf("Collection() error = %v", err)
		}
		byID := map[uuid.UUID]recipe.Summary{}
		for _, s := range all {
			byID[s.ID] = s
		}
		// The join with the saves must not double a recipe someone else saved too.
		if len(byID) != len(all) {
			t.Errorf("Collection() has %d entries for %d recipes", len(all), len(byID))
		}
		if got := byID[matesSaved].SavedAt; got == nil || !got.Equal(savedAt) {
			t.Errorf("matesSaved: SavedAt = %v, want %v", got, savedAt)
		}
		for name, id := range map[string]uuid.UUID{"mine": mine, "mates": mates, "matesPublic": matesPublic} {
			if s, ok := byID[id]; !ok || s.Saved || s.SavedAt != nil {
				t.Errorf("%s: in collection %t, Saved %t, SavedAt %v; want true, false, nil", name, ok, s.Saved, s.SavedAt)
			}
		}
	})

	t.Run("empty lists and an empty collection are never nil", func(t *testing.T) {
		alone := newUser(t, pool, "alone")
		all, err := repo.Collection(ctx, alone)
		if err != nil || all == nil || len(all) != 0 {
			t.Errorf("Collection() = %v, %v; want an empty, non-nil list", all, err)
		}
		insert(t, repo, uuid.Must(uuid.NewV7()), alone, minimalContent())
		all, err = repo.Collection(ctx, alone)
		if err != nil || len(all) != 1 {
			t.Fatalf("Collection() = %d entries, %v; want 1", len(all), err)
		}
		if s := all[0]; s.IngredientNames == nil || s.Diets == nil || s.Seasons == nil {
			t.Errorf("a list is nil: %+v", s)
		}
	})
}
