package itemcategory

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/platform/db/sqlcgen"
	"tuolino/internal/suggestion"
)

// PostgresRepository implements Repository on the item history.
type PostgresRepository struct {
	pool *pgxpool.Pool
}

// NewPostgresRepository takes the pool itself, because every assignment runs
// in a transaction.
func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{pool: pool}
}

var _ Repository = (*PostgresRepository)(nil)

func (r *PostgresRepository) Set(ctx context.Context, groupID uuid.UUID, a Assignment, now time.Time) (suggestion.Suggestion, bool, error) {
	var (
		stored  suggestion.Suggestion
		changed bool
	)
	err := pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		q := sqlcgen.New(tx)
		// The group first, then the history: the lock order of ADR 0017,
		// which deleting a group and putting a recipe on a list follow, too.
		if _, err := q.KeepGroup(ctx, groupID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrGroupNotFound
			}
			return err
		}
		var err error
		stored, changed, err = suggestion.SetCategoryIn(ctx, q, suggestion.CategoryUpdate{
			GroupID:  groupID,
			Name:     a.Name,
			Category: (*string)(a.Category),
			Clock:    string(a.Clock),
			SetAt:    now,
		})
		return err
	})
	if err != nil {
		return suggestion.Suggestion{}, false, err
	}
	return stored, changed, nil
}
