package recipe

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/platform/db/sqlcgen"
)

// txStarter is the part of *pgxpool.Pool that begins transactions.
type txStarter interface {
	BeginTx(ctx context.Context, opts pgx.TxOptions) (pgx.Tx, error)
}

// PostgresRepository implements Repository with the sqlc queries. It only
// translates types and errors; all rules live in the service, except the
// read rule, which lives in SQL (recipe_readable).
type PostgresRepository struct {
	// db starts transactions. It is nil inside a transaction, where InTx
	// joins the running one instead of starting another.
	db txStarter
	q  *sqlcgen.Queries
}

// NewPostgresRepository takes the pool itself: InTx needs it to begin
// transactions.
func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{db: pool, q: sqlcgen.New(pool)}
}

var _ Repository = (*PostgresRepository)(nil)

func (r *PostgresRepository) InTx(ctx context.Context, fn func(tx Repository) error) error {
	return r.inTx(ctx, pgx.TxOptions{}, func(tx *PostgresRepository) error { return fn(tx) })
}

// inTx runs fn in a transaction with the given options, or in the running
// one. pgx.BeginTxFunc commits if fn returns nil and rolls back otherwise,
// also when fn panics.
func (r *PostgresRepository) inTx(ctx context.Context, opts pgx.TxOptions, fn func(tx *PostgresRepository) error) error {
	if r.db == nil {
		return fn(r)
	}
	return pgx.BeginTxFunc(ctx, r.db, opts, func(tx pgx.Tx) error {
		return fn(&PostgresRepository{q: r.q.WithTx(tx)})
	})
}

func (r *PostgresRepository) CountByAuthor(ctx context.Context, author uuid.UUID) (int, error) {
	n, err := r.q.CountRecipesByAuthor(ctx, author)
	return int(n), err
}

func (r *PostgresRepository) Insert(ctx context.Context, id, author uuid.UUID, c Content) error {
	_, err := r.q.InsertRecipe(ctx, sqlcgen.InsertRecipeParams{
		ID:              id,
		AuthorID:        author,
		Visibility:      string(c.Visibility),
		Title:           c.Title,
		Description:     c.Description,
		Servings:        int32(c.Servings),
		DurationMinutes: toInt32(c.DurationMinutes),
		SourceURL:       c.SourceURL,
		Steps:           fromValues(c.Steps),
		Course:          fromValue(c.Course),
		Diets:           fromValues(c.Diets),
		Difficulty:      fromValue(c.Difficulty),
		Seasons:         fromValues(c.Seasons),
		Cuisine:         fromValue(c.Cuisine),
	})
	// ON CONFLICT DO NOTHING returns no row: the ID is taken.
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrIDTaken
	}
	return err
}

func (r *PostgresRepository) AuthorOf(ctx context.Context, id uuid.UUID) (uuid.UUID, error) {
	author, err := r.q.GetRecipeAuthor(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, ErrNotFound
	}
	return author, err
}

func (r *PostgresRepository) ReadableAuthorOf(ctx context.Context, viewer, id uuid.UUID) (uuid.UUID, error) {
	author, err := r.q.GetReadableRecipeAuthor(ctx, sqlcgen.GetReadableRecipeAuthorParams{ID: id, Viewer: viewer})
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, ErrNotFound
	}
	return author, err
}

// GetReadable reads the recipe and its ingredients with two queries. Outside
// a transaction both run in one read-only REPEATABLE READ transaction, so
// they see the same snapshot: a save in between cannot pair the old
// ServerSeq with the new ingredients.
func (r *PostgresRepository) GetReadable(ctx context.Context, viewer, id uuid.UUID) (Recipe, error) {
	var out Recipe
	opts := pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	err := r.inTx(ctx, opts, func(tx *PostgresRepository) error {
		row, err := tx.q.GetReadableRecipe(ctx, sqlcgen.GetReadableRecipeParams{Viewer: viewer, ID: id})
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		ingredients, err := tx.q.ListRecipeIngredients(ctx, []uuid.UUID{id})
		if err != nil {
			return fmt.Errorf("list ingredients: %w", err)
		}
		out = fromRow(row, ingredients)
		return nil
	})
	return out, err
}

func (r *PostgresRepository) UpdateIfCurrent(ctx context.Context, id, author uuid.UUID, baseSeq int64, c Content) (bool, error) {
	n, err := r.q.UpdateRecipeIfCurrent(ctx, sqlcgen.UpdateRecipeIfCurrentParams{
		Visibility:      string(c.Visibility),
		Title:           c.Title,
		Description:     c.Description,
		Servings:        int32(c.Servings),
		DurationMinutes: toInt32(c.DurationMinutes),
		SourceURL:       c.SourceURL,
		Steps:           fromValues(c.Steps),
		Course:          fromValue(c.Course),
		Diets:           fromValues(c.Diets),
		Difficulty:      fromValue(c.Difficulty),
		Seasons:         fromValues(c.Seasons),
		Cuisine:         fromValue(c.Cuisine),
		ID:              id,
		AuthorID:        author,
		BaseSeq:         baseSeq,
	})
	return n > 0, err
}

func (r *PostgresRepository) ReplaceIngredients(ctx context.Context, id uuid.UUID, ingredients []Ingredient) error {
	if err := r.q.DeleteRecipeIngredients(ctx, id); err != nil {
		return fmt.Errorf("delete ingredients: %w", err)
	}
	if len(ingredients) == 0 {
		return nil
	}
	rows := make([]sqlcgen.InsertRecipeIngredientsParams, len(ingredients))
	for i, ing := range ingredients {
		rows[i] = sqlcgen.InsertRecipeIngredientsParams{
			RecipeID: id,
			Position: int32(i),
			Name:     ing.Name,
			Quantity: ing.Quantity,
			Unit:     fromValue(ing.Unit),
			Note:     ing.Note,
			Optional: ing.Optional,
			Section:  ing.Section,
			StepNo:   toInt32(ing.Step),
		}
	}
	if _, err := r.q.InsertRecipeIngredients(ctx, rows); err != nil {
		return fmt.Errorf("insert ingredients: %w", err)
	}
	return nil
}

func (r *PostgresRepository) Delete(ctx context.Context, id, author uuid.UUID) (bool, error) {
	n, err := r.q.DeleteRecipe(ctx, sqlcgen.DeleteRecipeParams{ID: id, AuthorID: author})
	return n > 0, err
}

// fromRow turns a database row into a Recipe. Lists are never nil, so the
// API answers [] and not null.
func fromRow(row sqlcgen.GetReadableRecipeRow, ingredients []sqlcgen.RecipeIngredient) Recipe {
	rec := row.Recipe
	out := Recipe{
		ID: rec.ID,
		Author: Author{
			ID:          rec.AuthorID,
			DisplayName: row.AuthorName,
			AvatarURL:   row.AuthorAvatarURL,
		},
		Content: Content{
			Title:           rec.Title,
			Servings:        int(rec.Servings),
			Visibility:      Visibility(rec.Visibility),
			Description:     rec.Description,
			SourceURL:       rec.SourceURL,
			DurationMinutes: toInt(rec.DurationMinutes),
			Course:          toValue[Course](rec.Course),
			Difficulty:      toValue[Difficulty](rec.Difficulty),
			Cuisine:         toValue[Cuisine](rec.Cuisine),
			Diets:           toValues[Diet](rec.Diets),
			Seasons:         toValues[Season](rec.Seasons),
			Ingredients:     make([]Ingredient, len(ingredients)),
			Steps:           toValues[string](rec.Steps),
		},
		Locale:    rec.Locale,
		Saved:     row.Saved,
		CreatedAt: rec.CreatedAt,
		UpdatedAt: rec.UpdatedAt,
		ServerSeq: rec.ServerSeq,
	}
	if row.OriginalID != nil {
		out.CopiedFrom = &Origin{RecipeID: *row.OriginalID}
		if row.OriginalAuthorName != nil {
			out.CopiedFrom.AuthorName = *row.OriginalAuthorName
		}
	}
	for i, ing := range ingredients {
		out.Ingredients[i] = Ingredient{
			Name:     ing.Name,
			Quantity: ing.Quantity,
			Unit:     toValue[IngredientUnit](ing.Unit),
			Note:     ing.Note,
			Optional: ing.Optional,
			Section:  ing.Section,
			Step:     toInt(ing.StepNo),
		}
	}
	return out
}

// The helpers below convert between the domain types and the plain types
// sqlc uses. "~string" in a constraint means "any type whose underlying
// type is string", such as Course.

func fromValue[T ~string](v *T) *string {
	if v == nil {
		return nil
	}
	s := string(*v)
	return &s
}

func toValue[T ~string](s *string) *T {
	if s == nil {
		return nil
	}
	v := T(*s)
	return &v
}

// fromValues never returns nil: pgx writes a nil slice as NULL, which the
// NOT NULL array columns refuse.
func fromValues[T ~string](in []T) []string {
	out := make([]string, len(in))
	for i, v := range in {
		out[i] = string(v)
	}
	return out
}

func toValues[T ~string](in []string) []T {
	out := make([]T, len(in))
	for i, s := range in {
		out[i] = T(s)
	}
	return out
}

// toInt32 converts a checked number (a duration, a step) for the database.
// The validation keeps them far below the limit of int32.
func toInt32(v *int) *int32 {
	if v == nil {
		return nil
	}
	n := int32(*v)
	return &n
}

func toInt(v *int32) *int {
	if v == nil {
		return nil
	}
	n := int(*v)
	return &n
}
