package recipe

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/platform/db/sqlcgen"
)

const (
	// foreignKeyViolation is the SQLSTATE of a violated foreign key.
	foreignKeyViolation = "23503"
	// savesRecipeFK is the constraint that ties recipe_saves.recipe_id to
	// recipes.
	savesRecipeFK = "recipe_saves_recipe_id_fkey"
	// copiedFromFK is the constraint that ties recipes.copied_from_id to
	// the original recipe.
	copiedFromFK = "recipes_copied_from_id_fkey"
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

func (r *PostgresRepository) Insert(ctx context.Context, id, author, copiedFrom uuid.UUID, c Content) error {
	_, err := r.q.InsertRecipe(ctx, sqlcgen.InsertRecipeParams{
		ID:              id,
		AuthorID:        author,
		CopiedFromID:    copiedFrom,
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
	// The original was deleted while the insert waited for it: its
	// snapshot still saw the original, the foreign key check after the
	// delete's commit no longer does.
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == foreignKeyViolation && pgErr.ConstraintName == copiedFromFK {
		return errOriginalGone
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

func (r *PostgresRepository) GetReadable(ctx context.Context, viewer, id uuid.UUID) (Recipe, error) {
	recs, err := r.GetManyReadable(ctx, viewer, []uuid.UUID{id})
	if err != nil {
		return Recipe{}, err
	}
	if len(recs) == 0 {
		return Recipe{}, ErrNotFound
	}
	return recs[0], nil
}

// GetManyReadable reads the recipes and their ingredients with two queries.
// Outside a transaction both run in one read-only REPEATABLE READ
// transaction, so they see the same snapshot: a save in between cannot pair
// the old ServerSeq with the new ingredients.
func (r *PostgresRepository) GetManyReadable(ctx context.Context, viewer uuid.UUID, ids []uuid.UUID) ([]Recipe, error) {
	out := []Recipe{}
	opts := pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	err := r.inTx(ctx, opts, func(tx *PostgresRepository) error {
		rows, err := tx.q.ListReadableRecipes(ctx, sqlcgen.ListReadableRecipesParams{Viewer: viewer, Ids: ids})
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return nil
		}
		// Only the IDs the read rule let through: ListRecipeIngredients
		// has no rule of its own.
		readable := make([]uuid.UUID, len(rows))
		for i, row := range rows {
			readable[i] = row.Recipe.ID
		}
		ingredients, err := tx.q.ListRecipeIngredients(ctx, readable)
		if err != nil {
			return fmt.Errorf("list ingredients: %w", err)
		}
		// A map with the recipe ID as key gives every recipe its own
		// ingredients; they come ordered by recipe and position.
		byRecipe := make(map[uuid.UUID][]sqlcgen.RecipeIngredient, len(rows))
		for _, ing := range ingredients {
			byRecipe[ing.RecipeID] = append(byRecipe[ing.RecipeID], ing)
		}
		for _, row := range rows {
			out = append(out, fromRow(row, byRecipe[row.Recipe.ID]))
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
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
	var deleted bool
	err := r.inTx(ctx, pgx.TxOptions{}, func(tx *PostgresRepository) error {
		// Recipes, then items, each by ID: the order everybody keeps
		// ("Sperrreihenfolge" in docs/data-model.md). The DELETE alone
		// would lock the items in any order.
		if err := tx.q.LockRecipesWithCopies(ctx, []uuid.UUID{id}); err != nil {
			return fmt.Errorf("lock recipe: %w", err)
		}
		if err := tx.q.LockItemsOfRecipe(ctx, id); err != nil {
			return fmt.Errorf("lock items: %w", err)
		}
		n, err := tx.q.DeleteRecipe(ctx, sqlcgen.DeleteRecipeParams{ID: id, AuthorID: author})
		deleted = n > 0
		return err
	})
	return deleted && err == nil, err
}

func (r *PostgresRepository) Collection(ctx context.Context, viewer uuid.UUID) ([]Summary, error) {
	rows, err := r.q.ListRecipeCollection(ctx, viewer)
	if err != nil {
		return nil, err
	}
	out := make([]Summary, len(rows))
	for i, row := range rows {
		out[i] = Summary{
			ID:        row.ID,
			ServerSeq: row.ServerSeq,
			Relations: relationsOf(row.IsMine, row.IsSaved, row.IsHousehold),
			Author: Author{
				ID:          row.AuthorID,
				DisplayName: row.AuthorName,
				AvatarURL:   row.AuthorAvatarURL,
			},
			Visibility:      Visibility(row.Visibility),
			Title:           row.Title,
			Servings:        int(row.Servings),
			DurationMinutes: toInt(row.DurationMinutes),
			Course:          toValue[Course](row.Course),
			Difficulty:      toValue[Difficulty](row.Difficulty),
			Cuisine:         toValue[Cuisine](row.Cuisine),
			Diets:           toValues[Diet](row.Diets),
			Seasons:         toValues[Season](row.Seasons),
			IngredientNames: toValues[string](row.IngredientNames),
			Saved:           row.IsSaved,
			SavedAt:         row.SavedAt,
			CreatedAt:       row.CreatedAt,
			UpdatedAt:       row.UpdatedAt,
			Image: toImage(row.ImageID, row.ImageWidth, row.ImageHeight,
				row.ImageFocusX, row.ImageFocusY, row.ImageZoom),
			ImageSeq: row.ImageSeq,
		}
	}
	return out, nil
}

// relationsOf turns the flags of the collection query into the relations,
// in the order of the value set.
func relationsOf(mine, saved, household bool) []Relation {
	out := make([]Relation, 0, len(relations))
	for _, rel := range []struct {
		set bool
		r   Relation
	}{{mine, RelationMine}, {saved, RelationSaved}, {household, RelationHousehold}} {
		if rel.set {
			out = append(out, rel.r)
		}
	}
	return out
}

func (r *PostgresRepository) AddSave(ctx context.Context, user, id uuid.UUID) (bool, error) {
	n, err := r.q.InsertRecipeSave(ctx, sqlcgen.InsertRecipeSaveParams{UserID: user, RecipeID: id})
	// The recipe was deleted after the service checked it.
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == foreignKeyViolation && pgErr.ConstraintName == savesRecipeFK {
		return false, ErrNotFound
	}
	return n > 0, err
}

func (r *PostgresRepository) CountReadableSaves(ctx context.Context, user uuid.UUID) (int, error) {
	n, err := r.q.CountReadableRecipeSaves(ctx, user)
	return int(n), err
}

func (r *PostgresRepository) RemoveSave(ctx context.Context, user, id uuid.UUID) error {
	return r.q.DeleteRecipeSave(ctx, sqlcgen.DeleteRecipeSaveParams{UserID: user, RecipeID: id})
}

// fromRow turns a database row into a Recipe. Lists are never nil, so the
// API answers [] and not null.
func fromRow(row sqlcgen.ListReadableRecipesRow, ingredients []sqlcgen.RecipeIngredient) Recipe {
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
		Image: toImage(row.ImageID, row.ImageWidth, row.ImageHeight,
			row.ImageFocusX, row.ImageFocusY, row.ImageZoom),
		ImageSeq: row.ImageSeq,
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

// toImage builds the image from its nullable columns. sqlc gives every query
// a row type of its own, so it takes the columns and not a row. They are all
// set or all NULL (recipe_images_all_or_none_check, and the LEFT JOIN without
// a row); checking each one keeps a broken row from causing a panic.
func toImage(id *uuid.UUID, width, height *int32, focusX, focusY, zoom *float64) *Image {
	if id == nil || width == nil || height == nil || focusX == nil || focusY == nil || zoom == nil {
		return nil
	}
	return &Image{
		ID:     *id,
		Width:  int(*width),
		Height: int(*height),
		FocusX: *focusX,
		FocusY: *focusY,
		Zoom:   *zoom,
	}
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
