package recipe_test

import (
	"context"
	"errors"
	"reflect"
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
		if err := tx.Insert(context.Background(), id, author, c); err != nil {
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
			if err := repo.Insert(ctx, id, who, fullContent()); !errors.Is(err, recipe.ErrIDTaken) {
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
