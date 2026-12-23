package item

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/activity"
	"tuolino/internal/group"
	"tuolino/internal/platform/db/sqlcgen"
	"tuolino/internal/recipe"
	"tuolino/internal/suggestion"
)

const (
	// foreignKeyViolation is the SQLSTATE of a violated foreign key.
	foreignKeyViolation = "23503"
	// itemsListFK is the constraint that ties items.list_id to lists.
	itemsListFK = "items_list_id_fkey"
)

// txStarter is the part of *pgxpool.Pool that begins transactions.
type txStarter interface {
	Begin(ctx context.Context) (pgx.Tx, error)
}

// PostgresRepository implements Repository with the sqlc queries. It only
// translates types and errors; all rules live in the service.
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
	if r.db == nil {
		return fn(r)
	}
	// BeginFunc commits if fn returns nil and rolls back otherwise, also
	// when fn panics.
	return pgx.BeginFunc(ctx, r.db, func(tx pgx.Tx) error {
		return fn(&PostgresRepository{q: r.q.WithTx(tx)})
	})
}

func (r *PostgresRepository) Create(ctx context.Context, it Item) (Item, error) {
	clocks, err := json.Marshal(it.Clocks)
	if err != nil {
		return Item{}, fmt.Errorf("marshal clocks: %w", err)
	}
	row, err := r.q.CreateItem(ctx, sqlcgen.CreateItemParams{
		ID:          it.ID,
		ListID:      it.ListID,
		Name:        it.Name,
		Quantity:    it.Quantity,
		Unit:        unitToText(it.Unit),
		Note:        it.Note,
		CreatedBy:   it.CreatedBy,
		FieldClocks: clocks,
		SortKey:     it.SortKey,
		RecipeID:    it.RecipeID,
	})
	// ON CONFLICT DO NOTHING returns no row when the ID exists.
	if errors.Is(err, pgx.ErrNoRows) {
		return Item{}, ErrIDTaken
	}
	if err != nil {
		return Item{}, err
	}
	return fromRow(row)
}

func (r *PostgresRepository) Get(ctx context.Context, itemID uuid.UUID) (Item, error) {
	row, err := r.q.GetItem(ctx, itemID)
	if err != nil {
		return Item{}, notFoundIfNoRows(err)
	}
	return fromRow(row)
}

func (r *PostgresRepository) GetForUpdate(ctx context.Context, itemID uuid.UUID) (Item, error) {
	row, err := r.q.GetItemForUpdate(ctx, itemID)
	if err != nil {
		return Item{}, notFoundIfNoRows(err)
	}
	return fromRow(row)
}

func (r *PostgresRepository) LockInGroup(ctx context.Context, groupID uuid.UUID, itemIDs []uuid.UUID) ([]Item, error) {
	rows, err := r.q.LockItemsInGroup(ctx, sqlcgen.LockItemsInGroupParams{
		ItemIds: itemIDs,
		GroupID: groupID,
	})
	if err != nil {
		return nil, err
	}
	return fromRows(rows)
}

func (r *PostgresRepository) ListInGroup(ctx context.Context, groupID uuid.UUID, itemIDs []uuid.UUID) ([]Item, error) {
	rows, err := r.q.ListItemsInGroup(ctx, sqlcgen.ListItemsInGroupParams{
		ItemIds: itemIDs,
		GroupID: groupID,
	})
	if err != nil {
		return nil, err
	}
	return fromRows(rows)
}

func (r *PostgresRepository) HasBatch(ctx context.Context, groupID uuid.UUID, clock HLC) (bool, error) {
	return activity.HasBatchIn(ctx, r.q, groupID, string(clock))
}

func (r *PostgresRepository) KeepGroup(ctx context.Context, actor, groupID uuid.UUID) error {
	err := group.KeepIn(ctx, r.q, actor, groupID)
	if errors.Is(err, group.ErrNotFound) {
		return ErrNotFound
	}
	return err
}

func (r *PostgresRepository) LockList(ctx context.Context, actor, groupID, listID uuid.UUID) error {
	err := r.KeepGroup(ctx, actor, groupID)
	if err == nil {
		_, err = r.q.LockList(ctx, sqlcgen.LockListParams{ID: listID, GroupID: groupID})
	}
	if errors.Is(err, ErrNotFound) || errors.Is(err, pgx.ErrNoRows) {
		return ErrListNotFound
	}
	return err
}

func (r *PostgresRepository) ListArchived(ctx context.Context, groupID, listID uuid.UUID) (bool, error) {
	row, err := r.q.GetList(ctx, listID)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, ErrListNotFound
	}
	if err != nil {
		return false, err
	}
	if row.GroupID != groupID {
		return false, ErrListNotFound
	}
	return row.ArchivedAt != nil, nil
}

func (r *PostgresRepository) RecipeSource(ctx context.Context, viewer, groupID, recipeID uuid.UUID) (recipe.Source, error) {
	return recipe.SourceIn(ctx, r.q, viewer, groupID, recipeID)
}

func (r *PostgresRepository) ListForList(ctx context.Context, listID uuid.UUID) ([]Item, error) {
	rows, err := r.q.ListItemsForList(ctx, listID)
	if err != nil {
		return nil, err
	}
	return fromRows(rows)
}

func (r *PostgresRepository) ListForLists(ctx context.Context, listIDs []uuid.UUID) ([]Item, error) {
	rows, err := r.q.ListItemsForLists(ctx, listIDs)
	if err != nil {
		return nil, err
	}
	return fromRows(rows)
}

func (r *PostgresRepository) MaxSortKey(ctx context.Context, listID uuid.UUID) (string, error) {
	return r.q.MaxItemSortKey(ctx, listID)
}

func (r *PostgresRepository) Apply(ctx context.Context, itemID uuid.UUID, u Update) (Item, error) {
	clocks, err := json.Marshal(u.Clocks)
	if err != nil {
		return Item{}, fmt.Errorf("marshal clocks: %w", err)
	}
	row, err := r.q.ApplyItemUpdate(ctx, sqlcgen.ApplyItemUpdateParams{
		ID:          itemID,
		SetListID:   u.ListID.Set,
		ListID:      u.ListID.Value,
		SetName:     u.Name.Set,
		Name:        u.Name.Value,
		SetQuantity: u.Quantity.Set,
		Quantity:    u.Quantity.Value,
		SetUnit:     u.Unit.Set,
		Unit:        unitToText(u.Unit.Value),
		SetNote:     u.Note.Set,
		Note:        u.Note.Value,
		SetChecked:  u.Checked.Set,
		Checked:     u.Checked.Value,
		CheckedBy:   u.CheckedBy,
		CheckedAt:   u.CheckedAt,
		SetSortKey:  u.SortKey.Set,
		SortKey:     u.SortKey.Value,
		UpdatedBy:   u.UpdatedBy,
		UpdatedAt:   u.UpdatedAt,
		Clocks:      clocks,
	})
	if err != nil {
		// The target of a move was deleted after the service checked it.
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == foreignKeyViolation && pgErr.ConstraintName == itemsListFK {
			return Item{}, ErrListNotFound
		}
		return Item{}, notFoundIfNoRows(err)
	}
	return fromRow(row)
}

func (r *PostgresRepository) MarkDeleted(ctx context.Context, itemID uuid.UUID) (Item, error) {
	row, err := r.q.MarkItemDeleted(ctx, itemID)
	if err != nil {
		return Item{}, notFoundIfNoRows(err)
	}
	return fromRow(row)
}

func (r *PostgresRepository) MarkCheckedDeleted(ctx context.Context, listID uuid.UUID, itemIDs []uuid.UUID) ([]Item, error) {
	rows, err := r.q.MarkCheckedItemsDeleted(ctx, sqlcgen.MarkCheckedItemsDeletedParams{
		ListID:  listID,
		ItemIds: itemIDs,
	})
	if err != nil {
		return nil, err
	}
	return fromRows(rows)
}

func (r *PostgresRepository) Tombstones(ctx context.Context, listID uuid.UUID, itemIDs []uuid.UUID) ([]Item, error) {
	rows, err := r.q.ListItemTombstones(ctx, sqlcgen.ListItemTombstonesParams{
		ListID:  listID,
		ItemIds: itemIDs,
	})
	if err != nil {
		return nil, err
	}
	return fromRows(rows)
}

func (r *PostgresRepository) DeleteTombstones(ctx context.Context, cutoff time.Time) (int64, error) {
	return r.q.DeleteItemTombstones(ctx, cutoff)
}

func (r *PostgresRepository) RecordActivity(ctx context.Context, entry activity.NewEntry) (activity.Entry, error) {
	return activity.CreateIn(ctx, r.q, entry)
}

func (r *PostgresRepository) RecordHistory(ctx context.Context, rec suggestion.Record) error {
	return suggestion.RecordIn(ctx, r.q, rec)
}

func (r *PostgresRepository) RecordHistoryUses(ctx context.Context, uses suggestion.Uses) error {
	return suggestion.RecordUsesIn(ctx, r.q, uses)
}

func (r *PostgresRepository) RecordHistoryRename(ctx context.Context, rec suggestion.Record) error {
	return suggestion.RecordRenameIn(ctx, r.q, rec)
}

func (r *PostgresRepository) UpdateHistoryQuantity(ctx context.Context, upd suggestion.QuantityUpdate) error {
	return suggestion.UpdateQuantityIn(ctx, r.q, upd)
}

func fromRow(row sqlcgen.Item) (Item, error) {
	var clocks Clocks
	if err := json.Unmarshal(row.FieldClocks, &clocks); err != nil {
		return Item{}, fmt.Errorf("unmarshal clocks of item %s: %w", row.ID, err)
	}
	var unit *Unit
	if row.Unit != nil {
		u := Unit(*row.Unit)
		unit = &u
	}
	return Item{
		ID:        row.ID,
		ListID:    row.ListID,
		Name:      row.Name,
		Quantity:  row.Quantity,
		Unit:      unit,
		Note:      row.Note,
		Checked:   row.Checked,
		SortKey:   row.SortKey,
		RecipeID:  row.RecipeID,
		CheckedBy: row.CheckedBy,
		CheckedAt: row.CheckedAt,
		CreatedBy: row.CreatedBy,
		CreatedAt: row.CreatedAt,
		UpdatedBy: row.UpdatedBy,
		UpdatedAt: row.UpdatedAt,
		DeletedAt: row.DeletedAt,
		Clocks:    clocks,
		ServerSeq: row.ServerSeq,
	}, nil
}

// fromRows translates every row with fromRow.
func fromRows(rows []sqlcgen.Item) ([]Item, error) {
	out := make([]Item, len(rows))
	for i, row := range rows {
		var err error
		if out[i], err = fromRow(row); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func unitToText(u *Unit) *string {
	if u == nil {
		return nil
	}
	s := string(*u)
	return &s
}

// notFoundIfNoRows turns pgx's "no row" into the domain error.
func notFoundIfNoRows(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}
