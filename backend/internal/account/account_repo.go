package account

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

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

func (r *PostgresRepository) LockUser(ctx context.Context, userID uuid.UUID) error {
	if _, err := r.q.LockUser(ctx, userID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	return nil
}

func (r *PostgresRepository) Memberships(ctx context.Context, userID uuid.UUID, lock bool) ([]group.Membership, error) {
	if lock {
		// This locks more groups than the ones read below: also those the
		// user has left. The user is locked already, so no membership can
		// be added in between.
		if err := r.q.LockGroupsOfAccount(ctx, userID); err != nil {
			return nil, fmt.Errorf("lock groups: %w", err)
		}
	}
	rows, err := r.q.ListGroupsForUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	var out []group.Membership
	for _, row := range rows {
		out = append(out, group.Membership{Group: fromRow(row.Group), Role: group.Role(row.Role)})
	}
	return out, nil
}

func (r *PostgresRepository) Members(ctx context.Context, groupIDs []uuid.UUID) (map[uuid.UUID][]group.Member, error) {
	rows, err := r.q.ListGroupMembers(ctx, groupIDs)
	if err != nil {
		return nil, err
	}
	out := make(map[uuid.UUID][]group.Member, len(groupIDs))
	for _, row := range rows {
		m := group.Member{
			UserID:      row.UserID,
			DisplayName: row.DisplayName,
			Role:        group.Role(row.Role),
			JoinedAt:    row.JoinedAt,
		}
		if row.AvatarURL != nil {
			m.AvatarURL = *row.AvatarURL
		}
		out[row.GroupID] = append(out[row.GroupID], m)
	}
	return out, nil
}

func (r *PostgresRepository) ListCounts(ctx context.Context, groupIDs []uuid.UUID) (map[uuid.UUID]int, error) {
	rows, err := r.q.CountListsByGroup(ctx, groupIDs)
	if err != nil {
		return nil, err
	}
	out := make(map[uuid.UUID]int, len(rows))
	for _, row := range rows {
		out[row.GroupID] = int(row.ListCount)
	}
	return out, nil
}

func (r *PostgresRepository) LockContent(ctx context.Context, userID uuid.UUID, deleteGroupIDs []uuid.UUID) error {
	if err := r.q.LockListsOfAccount(ctx, userID); err != nil {
		return fmt.Errorf("lock lists: %w", err)
	}
	// With the user locked, nobody can add a recipe in their name.
	recipeIDs, err := r.q.ListRecipeIDsByAuthor(ctx, userID)
	if err != nil {
		return fmt.Errorf("list recipes: %w", err)
	}
	if err := r.q.LockRecipesWithCopies(ctx, recipeIDs); err != nil {
		return fmt.Errorf("lock recipes: %w", err)
	}
	// No recipes or groups is a nil slice, which arrives as NULL and
	// matches nothing.
	err = r.q.LockItemsOfAccount(ctx, sqlcgen.LockItemsOfAccountParams{
		UserID:    userID,
		RecipeIds: recipeIDs,
		GroupIds:  deleteGroupIDs,
	})
	if err != nil {
		return fmt.Errorf("lock items: %w", err)
	}
	err = r.q.LockSavesOfAccount(ctx, sqlcgen.LockSavesOfAccountParams{UserID: userID, RecipeIds: recipeIDs})
	if err != nil {
		return fmt.Errorf("lock saves: %w", err)
	}
	return nil
}

func (r *PostgresRepository) RemoveMember(ctx context.Context, groupID, userID uuid.UUID) error {
	n, err := r.q.RemoveGroupMember(ctx, sqlcgen.RemoveGroupMemberParams{GroupID: groupID, UserID: userID})
	return errIfNone(n, err, "remove member")
}

func (r *PostgresRepository) SetRole(ctx context.Context, groupID, userID uuid.UUID, role group.Role) error {
	n, err := r.q.SetGroupMemberRole(ctx, sqlcgen.SetGroupMemberRoleParams{
		GroupID: groupID,
		UserID:  userID,
		Role:    string(role),
	})
	return errIfNone(n, err, "set role")
}

func (r *PostgresRepository) DeleteGroup(ctx context.Context, groupID uuid.UUID) error {
	n, err := r.q.DeleteGroup(ctx, groupID)
	return errIfNone(n, err, "delete group")
}

func (r *PostgresRepository) DetachItems(ctx context.Context, userID uuid.UUID) error {
	return r.q.DetachItemsFromAccount(ctx, userID)
}

func (r *PostgresRepository) DeleteRecipes(ctx context.Context, userID uuid.UUID) error {
	return r.q.DeleteRecipesByAuthor(ctx, userID)
}

func (r *PostgresRepository) DeleteUser(ctx context.Context, userID uuid.UUID) error {
	n, err := r.q.DeleteUser(ctx, userID)
	return errIfNone(n, err, "delete user")
}

// errIfNone turns an UPDATE or DELETE that hit no row into an error. Inside
// the deletion every row was just read under a lock, so a missing one means
// something is wrong; it is not a case to ignore. The transaction rolls
// back.
func errIfNone(rowsAffected int64, err error, what string) error {
	if err != nil {
		return err
	}
	if rowsAffected == 0 {
		return fmt.Errorf("%s: no row affected", what)
	}
	return nil
}

func fromRow(row sqlcgen.Group) group.Group {
	return group.Group{ID: row.ID, Name: row.Name, CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt}
}
