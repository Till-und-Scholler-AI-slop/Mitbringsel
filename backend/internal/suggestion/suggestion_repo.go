package suggestion

import (
	"context"
	"math"

	"github.com/google/uuid"

	"tuolino/internal/platform/db/sqlcgen"
)

// PostgresRepository implements Repository with the sqlc queries.
type PostgresRepository struct {
	q *sqlcgen.Queries
}

// NewPostgresRepository returns a repository on the given queries.
func NewPostgresRepository(q *sqlcgen.Queries) *PostgresRepository {
	return &PostgresRepository{q: q}
}

var _ Repository = (*PostgresRepository)(nil)

// RecordIn upserts an item history entry on q, which is typically bound to the
// caller's database transaction via q.WithTx(tx).
func RecordIn(ctx context.Context, q *sqlcgen.Queries, rec Record) error {
	return q.UpsertItemHistory(ctx, sqlcgen.UpsertItemHistoryParams{
		GroupID:      rec.GroupID,
		DisplayName:  rec.Name,
		LastQuantity: rec.Quantity,
		LastUnit:     rec.Unit,
		LastUsedAt:   rec.UsedAt,
	})
}

// RecordUsesIn counts one use for each name on q, in one statement. A name
// that appears twice counts twice.
func RecordUsesIn(ctx context.Context, q *sqlcgen.Queries, uses Uses) error {
	return q.UpsertItemHistoryUses(ctx, sqlcgen.UpsertItemHistoryUsesParams{
		GroupID:    uses.GroupID,
		Names:      uses.Names,
		LastUsedAt: uses.UsedAt,
	})
}

// RecordRenameIn records the new name of a renamed item on q without
// incrementing use_count of an existing entry.
func RecordRenameIn(ctx context.Context, q *sqlcgen.Queries, rec Record) error {
	return q.UpsertItemHistoryRename(ctx, sqlcgen.UpsertItemHistoryRenameParams{
		GroupID:      rec.GroupID,
		DisplayName:  rec.Name,
		LastQuantity: rec.Quantity,
		LastUnit:     rec.Unit,
		LastUsedAt:   rec.UsedAt,
	})
}

// UpdateQuantityIn updates the remembered quantity and unit of an existing
// history entry on q, typically inside the item update transaction.
func UpdateQuantityIn(ctx context.Context, q *sqlcgen.Queries, upd QuantityUpdate) error {
	return q.UpdateItemHistoryQuantity(ctx, sqlcgen.UpdateItemHistoryQuantityParams{
		GroupID:      upd.GroupID,
		DisplayName:  upd.Name,
		LastQuantity: upd.Quantity,
		LastUnit:     upd.Unit,
	})
}

func (r *PostgresRepository) ListForGroup(ctx context.Context, groupID uuid.UUID, limit int) ([]Suggestion, error) {
	if limit > math.MaxInt32 {
		limit = math.MaxInt32
	}
	rows, err := r.q.ListSuggestionsForGroup(ctx, sqlcgen.ListSuggestionsForGroupParams{
		GroupID: groupID,
		MaxRows: int32(limit),
	})
	if err != nil {
		return nil, err
	}
	out := make([]Suggestion, len(rows))
	for i, row := range rows {
		out[i] = Suggestion{
			ID:         row.ID,
			Name:       row.DisplayName,
			Quantity:   row.LastQuantity,
			Unit:       row.LastUnit,
			UseCount:   int(row.UseCount),
			LastUsedAt: row.LastUsedAt,
		}
	}
	return out, nil
}

func (r *PostgresRepository) Delete(ctx context.Context, groupID, suggestionID uuid.UUID) error {
	return r.q.DeleteSuggestion(ctx, sqlcgen.DeleteSuggestionParams{
		ID:      suggestionID,
		GroupID: groupID,
	})
}
