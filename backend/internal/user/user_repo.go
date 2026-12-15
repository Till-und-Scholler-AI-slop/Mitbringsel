package user

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"tuolino/internal/platform/db/sqlcgen"
)

// PostgresRepository implements Repository with the sqlc queries. It only
// translates types and errors; all rules live in the service.
type PostgresRepository struct {
	q *sqlcgen.Queries
}

// NewPostgresRepository takes the sqlc queries instead of the pool, so a
// caller can later pass q.WithTx(tx) to run them inside a transaction.
func NewPostgresRepository(q *sqlcgen.Queries) *PostgresRepository {
	return &PostgresRepository{q: q}
}

var _ Repository = (*PostgresRepository)(nil)

func (r *PostgresRepository) Get(ctx context.Context, id uuid.UUID) (User, error) {
	row, err := r.q.GetUserByID(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrNotFound
	}
	if err != nil {
		return User{}, err
	}
	return fromRow(row), nil
}

func (r *PostgresRepository) UpsertByGoogleSub(ctx context.Context, identity Identity) (User, error) {
	row, err := r.q.UpsertUserByGoogleSub(ctx, sqlcgen.UpsertUserByGoogleSubParams{
		GoogleSub:   identity.Subject,
		Email:       identity.Email,
		DisplayName: identity.Name,
		AvatarURL:   nullIfEmpty(identity.AvatarURL),
		NameGiven:   identity.nameGiven,
	})
	if err != nil {
		return User{}, err
	}
	return fromRow(row), nil
}

func (r *PostgresRepository) UpdatePreferences(ctx context.Context, id uuid.UUID, upd PreferencesUpdate) (User, error) {
	row, err := r.q.UpdateUserPreferences(ctx, sqlcgen.UpdateUserPreferencesParams{
		ID:     id,
		Locale: stringPtr(upd.Locale),
		Theme:  stringPtr(upd.Theme),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrNotFound
	}
	if err != nil {
		return User{}, err
	}
	return fromRow(row), nil
}

func (r *PostgresRepository) SetDisplayName(ctx context.Context, id uuid.UUID, name string) (User, error) {
	row, err := r.q.SetUserDisplayName(ctx, sqlcgen.SetUserDisplayNameParams{ID: id, DisplayName: name})
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrNotFound
	}
	if err != nil {
		return User{}, err
	}
	return fromRow(row), nil
}

func (r *PostgresRepository) ResetDisplayName(ctx context.Context, id uuid.UUID) (User, error) {
	row, err := r.q.ResetUserDisplayName(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrNotFound
	}
	if err != nil {
		return User{}, err
	}
	return fromRow(row), nil
}

func fromRow(row sqlcgen.User) User {
	u := User{
		ID:             row.ID,
		Email:          row.Email,
		DisplayName:    row.DisplayName,
		Locale:         Locale(row.Locale),
		Theme:          Theme(row.Theme),
		PreferencesSet: row.PreferencesSet,
		DisplayNameSet: row.DisplayNameSet,
		CreatedAt:      row.CreatedAt,
	}
	// sqlc maps the nullable column to *string; nil is SQL NULL.
	if row.AvatarURL != nil {
		u.AvatarURL = *row.AvatarURL
	}
	return u
}

// stringPtr converts a pointer to a string-based type into *string for sqlc,
// keeping nil as SQL NULL.
func stringPtr[T ~string](p *T) *string {
	if p == nil {
		return nil
	}
	s := string(*p)
	return &s
}

// nullIfEmpty stores a missing avatar as NULL instead of an empty string, so
// the database has a single way to say "no avatar".
func nullIfEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
