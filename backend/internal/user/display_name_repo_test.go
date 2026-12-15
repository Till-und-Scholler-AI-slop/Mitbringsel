package user

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"tuolino/db/migrations"
	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/platform/db/sqlcgen"
)

// TestPostgresRepository_displayName covers the own display name (ADR 0015)
// and how sign-ins treat it. Like TestPostgresRepository it shares one
// container; each subtest has its own subject.
func TestPostgresRepository_displayName(t *testing.T) {
	pool := dbtest.NewPool(t)
	repo := NewPostgresRepository(sqlcgen.New(pool))
	ctx := context.Background()

	signIn := func(t *testing.T, identity Identity) User {
		t.Helper()
		u, err := repo.UpsertByGoogleSub(ctx, identity)
		if err != nil {
			t.Fatalf("UpsertByGoogleSub() error = %v", err)
		}
		return u
	}
	setName := func(t *testing.T, id uuid.UUID, name string) User {
		t.Helper()
		u, err := repo.SetDisplayName(ctx, id, name)
		if err != nil {
			t.Fatalf("SetDisplayName() error = %v", err)
		}
		return u
	}

	t.Run("new user stores the provider name as google name", func(t *testing.T) {
		u := signIn(t, testIdentity("dn-new"))

		assertName(t, u, "dn-new", false)
		assertGoogleName(t, pool, u.ID, ptr("dn-new"))
	})

	t.Run("set keeps preferences flag and marks the name as set", func(t *testing.T) {
		u := signIn(t, testIdentity("dn-set"))

		got := setName(t, u.ID, "Annchen")

		assertName(t, got, "Annchen", true)
		if got.PreferencesSet {
			t.Error("PreferencesSet = true, want false (ADR 0011)")
		}
		assertGoogleName(t, pool, u.ID, ptr("dn-set"))
	})

	t.Run("sign-in with a name keeps the own name and updates the google name", func(t *testing.T) {
		u := signIn(t, testIdentity("dn-keep"))
		setName(t, u.ID, "Annchen")

		renamed := testIdentity("dn-keep")
		renamed.Name = "Anna Neu"
		got := signIn(t, renamed)

		assertName(t, got, "Annchen", true)
		assertGoogleName(t, pool, u.ID, ptr("Anna Neu"))
	})

	t.Run("sign-in without a name keeps the google name", func(t *testing.T) {
		u := signIn(t, testIdentity("dn-noname"))
		setName(t, u.ID, "Annchen")

		fallback := testIdentity("dn-noname")
		fallback.Name = "dn-noname-local"
		fallback.nameGiven = false
		got := signIn(t, fallback)

		assertName(t, got, "Annchen", true)
		assertGoogleName(t, pool, u.ID, ptr("dn-noname"))
	})

	t.Run("sign-in without an own name updates the display name", func(t *testing.T) {
		u := signIn(t, testIdentity("dn-plain"))

		renamed := testIdentity("dn-plain")
		renamed.Name = "Anna Neu"
		got := signIn(t, renamed)

		if got.ID != u.ID {
			t.Errorf("ID = %v, want %v", got.ID, u.ID)
		}
		assertName(t, got, "Anna Neu", false)
		assertGoogleName(t, pool, u.ID, ptr("Anna Neu"))
	})

	t.Run("reset restores the google name", func(t *testing.T) {
		u := signIn(t, testIdentity("dn-reset"))
		setName(t, u.ID, "Annchen")
		renamed := testIdentity("dn-reset")
		renamed.Name = "Anna Neu"
		signIn(t, renamed)

		got, err := repo.ResetDisplayName(ctx, u.ID)
		if err != nil {
			t.Fatalf("ResetDisplayName() error = %v", err)
		}

		assertName(t, got, "Anna Neu", false)
	})

	t.Run("set stores the name in NFC", func(t *testing.T) {
		u := signIn(t, testIdentity("dn-nfc"))

		// e + combining acute accent; NFC makes it one character.
		got := setName(t, u.ID, "Amélie")

		assertName(t, got, "Amélie", true)
	})

	t.Run("set for a user without google name keeps the old name there", func(t *testing.T) {
		u := signIn(t, testIdentity("dn-legacy"))
		// What an older backend leaves behind: it never writes google_name.
		if _, err := pool.Exec(ctx, `UPDATE users SET google_name = NULL WHERE id = $1`, u.ID); err != nil {
			t.Fatalf("clear google_name: %v", err)
		}

		setName(t, u.ID, "Annchen")
		assertGoogleName(t, pool, u.ID, ptr("dn-legacy"))

		got, err := repo.ResetDisplayName(ctx, u.ID)
		if err != nil {
			t.Fatalf("ResetDisplayName() error = %v", err)
		}
		assertName(t, got, "dn-legacy", false)
	})

	t.Run("sign-in without a name for a user without google name fills it", func(t *testing.T) {
		u := signIn(t, testIdentity("dn-legacy-signin"))
		if _, err := pool.Exec(ctx, `UPDATE users SET google_name = NULL WHERE id = $1`, u.ID); err != nil {
			t.Fatalf("clear google_name: %v", err)
		}

		fallback := testIdentity("dn-legacy-signin")
		fallback.Name = "fallback"
		fallback.nameGiven = false
		signIn(t, fallback)

		assertGoogleName(t, pool, u.ID, ptr("dn-legacy-signin"))
	})

	t.Run("unknown id", func(t *testing.T) {
		if _, err := repo.SetDisplayName(ctx, uuid.New(), "Anna"); !errors.Is(err, ErrNotFound) {
			t.Errorf("SetDisplayName() error = %v, want %v", err, ErrNotFound)
		}
		if _, err := repo.ResetDisplayName(ctx, uuid.New()); !errors.Is(err, ErrNotFound) {
			t.Errorf("ResetDisplayName() error = %v, want %v", err, ErrNotFound)
		}
	})
}

// TestMigration00013Backfill checks that existing users keep their name as
// google name and start without an own one.
func TestMigration00013Backfill(t *testing.T) {
	pool := dbtest.NewEmptyPool(t)
	ctx := context.Background()

	sqlDB := stdlib.OpenDBFromPool(pool)
	t.Cleanup(func() { _ = sqlDB.Close() })
	provider, err := goose.NewProvider(goose.DialectPostgres, sqlDB, migrations.FS)
	if err != nil {
		t.Fatalf("create migration provider: %v", err)
	}
	// Version 12 is the schema just before 00013_user_display_name.sql.
	if _, err := provider.UpTo(ctx, 12); err != nil {
		t.Fatalf("UpTo(12): %v", err)
	}

	var id uuid.UUID
	err = pool.QueryRow(ctx,
		`INSERT INTO users (google_sub, email, display_name) VALUES ('sub-old', 'old@example.com', 'Anna Alt') RETURNING id`).Scan(&id)
	if err != nil {
		t.Fatalf("insert user: %v", err)
	}

	if _, err := provider.UpTo(ctx, 13); err != nil {
		t.Fatalf("UpTo(13): %v", err)
	}

	got, err := NewPostgresRepository(sqlcgen.New(pool)).Get(ctx, id)
	if err != nil {
		t.Fatalf("Get() error = %v", err)
	}
	assertName(t, got, "Anna Alt", false)
	assertGoogleName(t, pool, id, ptr("Anna Alt"))
}

func assertName(t *testing.T, got User, wantName string, wantSet bool) {
	t.Helper()
	if got.DisplayName != wantName {
		t.Errorf("DisplayName = %q, want %q", got.DisplayName, wantName)
	}
	if got.DisplayNameSet != wantSet {
		t.Errorf("DisplayNameSet = %t, want %t", got.DisplayNameSet, wantSet)
	}
}

// assertGoogleName reads the column directly: the domain type leaves it out.
func assertGoogleName(t *testing.T, pool *pgxpool.Pool, id uuid.UUID, want *string) {
	t.Helper()
	var got *string
	if err := pool.QueryRow(context.Background(), `SELECT google_name FROM users WHERE id = $1`, id).Scan(&got); err != nil {
		t.Fatalf("read google_name: %v", err)
	}
	switch {
	case got == nil && want == nil:
	case got == nil || want == nil || *got != *want:
		t.Errorf("google_name = %v, want %v", deref(got), deref(want))
	}
}

func ptr(s string) *string { return &s }

func deref(p *string) string {
	if p == nil {
		return "<NULL>"
	}
	return *p
}
