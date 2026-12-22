package activity

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"time"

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

// CreateIn inserts an activity entry on q, which is typically bound to the
// caller's database transaction via q.WithTx(tx). Returning the enriched Entry
// keeps the insert and actor lookup in one place across domains.
func CreateIn(ctx context.Context, q *sqlcgen.Queries, entry NewEntry) (Entry, error) {
	var detailBytes []byte
	if entry.Detail != nil {
		var err error
		detailBytes, err = json.Marshal(entry.Detail)
		if err != nil {
			return Entry{}, fmt.Errorf("marshal activity detail: %w", err)
		}
	}
	row, err := q.CreateActivityEntry(ctx, sqlcgen.CreateActivityEntryParams{
		GroupID:   entry.GroupID,
		ListID:    entry.ListID,
		ActorID:   entry.ActorID,
		Kind:      string(entry.Kind),
		ItemName:  entry.ItemName,
		ListName:  entry.ListName,
		Detail:    detailBytes,
		CreatedAt: entry.CreatedAt,
	})
	if err != nil {
		return Entry{}, err
	}
	return fromFields(
		row.ID, row.GroupID, row.ListID,
		row.ActorID, row.ActorName, row.ActorAvatarURL,
		row.Kind, row.ItemName, row.ListName, row.Detail, row.CreatedAt,
	)
}

// HasBatchIn reports whether the group has an entry with this
// Detail.BatchClock, on q like CreateIn. It only finds batches of the last 30
// days (Retention).
func HasBatchIn(ctx context.Context, q *sqlcgen.Queries, groupID uuid.UUID, batchClock string) (bool, error) {
	return q.HasRecipeBatch(ctx, sqlcgen.HasRecipeBatchParams{GroupID: groupID, BatchClock: batchClock})
}

// DeleteForListIn removes all activity entries of a list on q, typically
// inside the transaction that deletes the list (before recording listDeleted).
func DeleteForListIn(ctx context.Context, q *sqlcgen.Queries, listID uuid.UUID) error {
	return q.DeleteActivityForList(ctx, listID)
}

func (r *PostgresRepository) ListForGroup(ctx context.Context, groupID uuid.UUID, before *Cursor, limit int) ([]Entry, error) {
	if limit > math.MaxInt32 {
		limit = math.MaxInt32
	}
	maxRows := int32(limit)
	if before == nil {
		rows, err := r.q.ListGroupActivity(ctx, sqlcgen.ListGroupActivityParams{
			GroupID: groupID,
			MaxRows: maxRows,
		})
		if err != nil {
			return nil, err
		}
		out := make([]Entry, len(rows))
		for i, row := range rows {
			e, err := fromFields(
				row.ID, row.GroupID, row.ListID,
				row.ActorID, row.ActorName, row.ActorAvatarURL,
				row.Kind, row.ItemName, row.ListName, row.Detail, row.CreatedAt,
			)
			if err != nil {
				return nil, err
			}
			out[i] = e
		}
		return out, nil
	}

	rows, err := r.q.ListGroupActivityBefore(ctx, sqlcgen.ListGroupActivityBeforeParams{
		GroupID:         groupID,
		BeforeCreatedAt: before.CreatedAt,
		BeforeID:        before.ID,
		MaxRows:         maxRows,
	})
	if err != nil {
		return nil, err
	}
	out := make([]Entry, len(rows))
	for i, row := range rows {
		e, err := fromFields(
			row.ID, row.GroupID, row.ListID,
			row.ActorID, row.ActorName, row.ActorAvatarURL,
			row.Kind, row.ItemName, row.ListName, row.Detail, row.CreatedAt,
		)
		if err != nil {
			return nil, err
		}
		out[i] = e
	}
	return out, nil
}

func (r *PostgresRepository) DeleteOlderThan(ctx context.Context, cutoff time.Time) (int64, error) {
	return r.q.DeleteOldActivityEntries(ctx, cutoff)
}

func fromFields(
	id, groupID, listID uuid.UUID,
	actorID *uuid.UUID,
	actorName, actorAvatarURL *string,
	kind string,
	itemName, listName *string,
	detailRaw []byte,
	createdAt time.Time,
) (Entry, error) {
	var detail *Detail
	if len(detailRaw) > 0 {
		var d Detail
		if err := json.Unmarshal(detailRaw, &d); err != nil {
			return Entry{}, fmt.Errorf("unmarshal detail of activity %s: %w", id, err)
		}
		detail = &d
	}
	e := Entry{
		ID:        id,
		GroupID:   groupID,
		ListID:    listID,
		ActorID:   actorID,
		Kind:      Kind(kind),
		ItemName:  itemName,
		ListName:  listName,
		Detail:    detail,
		CreatedAt: createdAt,
	}
	if actorName != nil {
		e.ActorName = *actorName
	}
	if actorAvatarURL != nil {
		e.ActorAvatarURL = *actorAvatarURL
	}
	return e, nil
}
