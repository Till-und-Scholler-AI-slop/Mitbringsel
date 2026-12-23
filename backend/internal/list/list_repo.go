package list

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/activity"
	"tuolino/internal/group"
	"tuolino/internal/platform/db/sqlcgen"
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
// transactions that keep list changes and their activity entries atomic.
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

func (r *PostgresRepository) KeepGroup(ctx context.Context, actor, groupID uuid.UUID) error {
	err := group.KeepIn(ctx, r.q, actor, groupID)
	if errors.Is(err, group.ErrNotFound) {
		return ErrNotFound
	}
	return err
}

func (r *PostgresRepository) Create(ctx context.Context, groupID uuid.UUID, name string, icon Icon) (List, error) {
	row, err := r.q.CreateList(ctx, sqlcgen.CreateListParams{GroupID: groupID, Name: name, Icon: string(icon)})
	if err != nil {
		return List{}, err
	}
	return fromRow(row), nil
}

func (r *PostgresRepository) Get(ctx context.Context, listID uuid.UUID) (List, error) {
	row, err := r.q.GetList(ctx, listID)
	if err != nil {
		return List{}, notFoundIfNoRows(err)
	}
	return fromRow(row), nil
}

func (r *PostgresRepository) CountForGroup(ctx context.Context, groupID uuid.UUID) (int, error) {
	n, err := r.q.CountListsForGroup(ctx, groupID)
	return int(n), err
}

func (r *PostgresRepository) ListForGroup(ctx context.Context, groupID uuid.UUID, includeArchived bool) ([]List, error) {
	rows, err := r.q.ListListsForGroup(ctx, sqlcgen.ListListsForGroupParams{GroupID: groupID, IncludeArchived: includeArchived})
	if err != nil {
		return nil, err
	}
	out := make([]List, len(rows))
	for i, row := range rows {
		out[i] = fromRow(row)
	}
	return out, nil
}

func (r *PostgresRepository) Update(ctx context.Context, listID uuid.UUID, name string, icon Icon) (List, error) {
	row, err := r.q.UpdateList(ctx, sqlcgen.UpdateListParams{ID: listID, Name: name, Icon: string(icon)})
	if err != nil {
		return List{}, notFoundIfNoRows(err)
	}
	return fromRow(row), nil
}

func (r *PostgresRepository) SetArchived(ctx context.Context, listID uuid.UUID, archived bool) (List, bool, error) {
	row, err := r.q.SetListArchived(ctx, sqlcgen.SetListArchivedParams{ID: listID, Archived: archived})
	if err == nil {
		return fromRow(row), true, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return List{}, false, err
	}
	// No row updated: either the list does not exist or it is already in
	// the requested state.
	current, err := r.Get(ctx, listID)
	if err != nil {
		return List{}, false, err
	}
	return current, false, nil
}

func (r *PostgresRepository) Delete(ctx context.Context, listID uuid.UUID) (string, error) {
	// Lock the list first: if a concurrent delete already removed it,
	// return ErrNotFound without touching the listDeleted activity entry
	// that the first delete wrote. The locks also wait for concurrent item
	// transactions, so the deletion of the activity entries below sees what
	// those committed. Items cascade via FK; existing activity entries of
	// the list are removed explicitly because list_id has no FK to lists.
	if _, err := r.q.LockListForDeletion(ctx, listID); err != nil {
		return "", notFoundIfNoRows(err)
	}
	if err := r.q.LockItemsOfList(ctx, listID); err != nil {
		return "", fmt.Errorf("lock items: %w", err)
	}
	name, err := r.q.DeleteList(ctx, listID)
	if err != nil {
		return "", notFoundIfNoRows(err)
	}
	if err := activity.DeleteForListIn(ctx, r.q, listID); err != nil {
		return "", err
	}
	return name, nil
}

func (r *PostgresRepository) RecordActivity(ctx context.Context, entry activity.NewEntry) (activity.Entry, error) {
	return activity.CreateIn(ctx, r.q, entry)
}

func fromRow(row sqlcgen.List) List {
	return List{
		ID:         row.ID,
		GroupID:    row.GroupID,
		Name:       row.Name,
		Icon:       Icon(row.Icon),
		ArchivedAt: row.ArchivedAt,
		CreatedAt:  row.CreatedAt,
		UpdatedAt:  row.UpdatedAt,
		ServerSeq:  row.ServerSeq,
	}
}

// notFoundIfNoRows turns pgx's "no row" into the domain error.
func notFoundIfNoRows(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}
