package recipe

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"tuolino/internal/platform/db/sqlcgen"
)

// Source is a recipe as the origin of items on a shopping list (ADR 0017).
type Source struct {
	ID uuid.UUID
	// SharedTitle is the title if every member of the household may read the
	// recipe, and nil otherwise. What all members see, such as the activity,
	// takes the title from here, so a private one cannot slip through.
	SharedTitle *string
}

// SourceIn reads the recipe as the origin of items on a list of the group. q
// is typically bound to the caller's transaction via q.WithTx(tx): the
// recipe then cannot be deleted until that transaction ends. It returns
// ErrNotFound if the recipe does not exist or viewer may not read it now.
func SourceIn(ctx context.Context, q *sqlcgen.Queries, viewer, groupID, id uuid.UUID) (Source, error) {
	row, err := q.GetRecipeSource(ctx, sqlcgen.GetRecipeSourceParams{GroupID: groupID, ID: id, Viewer: viewer})
	if errors.Is(err, pgx.ErrNoRows) {
		return Source{}, ErrNotFound
	}
	if err != nil {
		return Source{}, err
	}
	source := Source{ID: id}
	if row.GroupReadable {
		source.SharedTitle = &row.Title
	}
	return source, nil
}
