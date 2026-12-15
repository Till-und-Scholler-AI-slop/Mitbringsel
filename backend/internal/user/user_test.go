package user

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
)

var errRepo = errors.New("repository failure")

// fakeRepo keeps users in a map keyed by subject. Like the real repository,
// Get returns ErrNotFound for unknown IDs, an upsert keeps the ID of an
// existing subject, and a login without a name keeps the stored name.
type fakeRepo struct {
	bySubject map[string]User
	// lastUpsert is the identity the service passed on, after normalising.
	lastUpsert Identity
	// updateCalls counts how many times UpdatePreferences was called.
	updateCalls int
	// setNames records the names SetDisplayName was called with.
	setNames []string
	// resetCalls counts how many times ResetDisplayName was called.
	resetCalls int
	// failWith, if set, is returned by every method.
	failWith error
}

func newFakeRepo() *fakeRepo {
	return &fakeRepo{bySubject: make(map[string]User)}
}

func (r *fakeRepo) Get(_ context.Context, id uuid.UUID) (User, error) {
	if r.failWith != nil {
		return User{}, r.failWith
	}
	for _, u := range r.bySubject {
		if u.ID == id {
			return u, nil
		}
	}
	return User{}, ErrNotFound
}

func (r *fakeRepo) UpsertByGoogleSub(_ context.Context, identity Identity) (User, error) {
	if r.failWith != nil {
		return User{}, r.failWith
	}
	r.lastUpsert = identity
	u, ok := r.bySubject[identity.Subject]
	if !ok {
		u = User{ID: uuid.New(), Locale: LocaleDE, Theme: ThemeSystem}
	}
	u.Email = identity.Email
	if identity.nameGiven || !ok {
		u.DisplayName = identity.Name
	}
	u.AvatarURL = identity.AvatarURL
	r.bySubject[identity.Subject] = u
	return u, nil
}

func (r *fakeRepo) UpdatePreferences(_ context.Context, id uuid.UUID, upd PreferencesUpdate) (User, error) {
	r.updateCalls++
	if r.failWith != nil {
		return User{}, r.failWith
	}
	for sub, u := range r.bySubject {
		if u.ID != id {
			continue
		}
		if upd.Locale != nil {
			u.Locale = *upd.Locale
		}
		if upd.Theme != nil {
			u.Theme = *upd.Theme
		}
		u.PreferencesSet = true
		r.bySubject[sub] = u
		return u, nil
	}
	return User{}, ErrNotFound
}

func (r *fakeRepo) SetDisplayName(_ context.Context, id uuid.UUID, name string) (User, error) {
	r.setNames = append(r.setNames, name)
	return r.updateByID(id, func(u *User) {
		u.DisplayName = name
		u.DisplayNameSet = true
	})
}

func (r *fakeRepo) ResetDisplayName(_ context.Context, id uuid.UUID) (User, error) {
	r.resetCalls++
	return r.updateByID(id, func(u *User) { u.DisplayNameSet = false })
}

// updateByID applies change to the user with this ID, or fails like the real
// repository.
func (r *fakeRepo) updateByID(id uuid.UUID, change func(*User)) (User, error) {
	if r.failWith != nil {
		return User{}, r.failWith
	}
	for sub, u := range r.bySubject {
		if u.ID == id {
			change(&u)
			r.bySubject[sub] = u
			return u, nil
		}
	}
	return User{}, ErrNotFound
}

func TestService_SignIn(t *testing.T) {
	tests := []struct {
		name     string
		identity Identity
		// want is the identity the repository receives.
		want    Identity
		wantErr error
	}{
		{
			name:     "complete identity is stored as is",
			identity: Identity{Subject: "sub-1", Email: "anna@example.com", Name: "Anna", AvatarURL: "https://example.com/a.png"},
			want:     Identity{Subject: "sub-1", Email: "anna@example.com", Name: "Anna", AvatarURL: "https://example.com/a.png", nameGiven: true},
		},
		{
			name:     "surrounding whitespace is trimmed",
			identity: Identity{Subject: " sub-1 ", Email: " anna@example.com ", Name: " Anna Müller ", AvatarURL: " https://example.com/a.png "},
			want:     Identity{Subject: "sub-1", Email: "anna@example.com", Name: "Anna Müller", AvatarURL: "https://example.com/a.png", nameGiven: true},
		},
		{
			name:     "missing name falls back to email local part",
			identity: Identity{Subject: "sub-1", Email: "anna.mueller@example.com"},
			want:     Identity{Subject: "sub-1", Email: "anna.mueller@example.com", Name: "anna.mueller"},
		},
		{
			name:     "blank name falls back to email local part",
			identity: Identity{Subject: "sub-1", Email: "anna@example.com", Name: "   "},
			want:     Identity{Subject: "sub-1", Email: "anna@example.com", Name: "anna"},
		},
		{
			name:     "missing subject",
			identity: Identity{Email: "anna@example.com", Name: "Anna"},
			wantErr:  ErrInvalidIdentity,
		},
		{
			name:     "blank subject",
			identity: Identity{Subject: "  ", Email: "anna@example.com", Name: "Anna"},
			wantErr:  ErrInvalidIdentity,
		},
		{
			name:     "missing email",
			identity: Identity{Subject: "sub-1", Name: "Anna"},
			wantErr:  ErrInvalidIdentity,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo := newFakeRepo()
			svc := NewService(repo, nil)

			got, err := svc.SignIn(context.Background(), tt.identity)

			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("SignIn() error = %v, want %v", err, tt.wantErr)
			}
			if tt.wantErr != nil {
				if len(repo.bySubject) != 0 {
					t.Error("SignIn() stored a user despite invalid identity")
				}
				return
			}
			if repo.lastUpsert != tt.want {
				t.Errorf("repository got %+v, want %+v", repo.lastUpsert, tt.want)
			}
			if got.DisplayName != tt.want.Name {
				t.Errorf("DisplayName = %q, want %q", got.DisplayName, tt.want.Name)
			}
		})
	}
}

func TestService_SignIn_keepsStoredName(t *testing.T) {
	tests := []struct {
		name     string
		nameSent string
		want     string
	}{
		{name: "missing name keeps the stored one", nameSent: "", want: "Anna Schäfer"},
		{name: "blank name keeps the stored one", nameSent: "   ", want: "Anna Schäfer"},
		{name: "new name replaces the stored one", nameSent: "Anna S.", want: "Anna S."},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := NewService(newFakeRepo(), nil)
			ctx := context.Background()
			if _, err := svc.SignIn(ctx, Identity{Subject: "sub-1", Email: "anna@example.com", Name: "Anna Schäfer"}); err != nil {
				t.Fatalf("first SignIn() error = %v", err)
			}

			got, err := svc.SignIn(ctx, Identity{Subject: "sub-1", Email: "anna@example.com", Name: tt.nameSent})
			if err != nil {
				t.Fatalf("second SignIn() error = %v", err)
			}
			if got.DisplayName != tt.want {
				t.Errorf("DisplayName = %q, want %q", got.DisplayName, tt.want)
			}
		})
	}
}

func TestService_SignIn_repoError(t *testing.T) {
	repo := newFakeRepo()
	repo.failWith = errRepo
	svc := NewService(repo, nil)

	_, err := svc.SignIn(context.Background(), Identity{Subject: "sub-1", Email: "anna@example.com"})
	if !errors.Is(err, errRepo) {
		t.Errorf("SignIn() error = %v, want %v", err, errRepo)
	}
}

func TestDevSubject(t *testing.T) {
	tests := []struct {
		email string
		want  string
	}{
		{email: "anna@example.com", want: "dev:anna@example.com"},
		{email: "  anna@example.com\t", want: "dev:anna@example.com"},
		{email: "", want: "dev:"},
	}

	for _, tt := range tests {
		if got := DevSubject(tt.email); got != tt.want {
			t.Errorf("DevSubject(%q) = %q, want %q", tt.email, got, tt.want)
		}
	}
}

func TestService_Get(t *testing.T) {
	repo := newFakeRepo()
	svc := NewService(repo, nil)
	ctx := context.Background()

	created, err := svc.SignIn(ctx, Identity{Subject: "sub-1", Email: "anna@example.com", Name: "Anna"})
	if err != nil {
		t.Fatalf("SignIn() error = %v", err)
	}

	got, err := svc.Get(ctx, created.ID)
	if err != nil {
		t.Fatalf("Get() error = %v", err)
	}
	if got != created {
		t.Errorf("Get() = %+v, want %+v", got, created)
	}
}

func TestService_Get_errors(t *testing.T) {
	tests := []struct {
		name     string
		failWith error
		wantErr  error
	}{
		{name: "unknown id", wantErr: ErrNotFound},
		{name: "repository failure", failWith: errRepo, wantErr: errRepo},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo := newFakeRepo()
			repo.failWith = tt.failWith
			svc := NewService(repo, nil)

			if _, err := svc.Get(context.Background(), uuid.New()); !errors.Is(err, tt.wantErr) {
				t.Errorf("Get() error = %v, want %v", err, tt.wantErr)
			}
		})
	}
}

func TestService_UpdatePreferences(t *testing.T) {
	localePtr := func(l Locale) *Locale { return &l }
	themePtr := func(th Theme) *Theme { return &th }

	tests := []struct {
		name        string
		upd         PreferencesUpdate
		unknownID   bool
		failWith    error
		wantLocale  Locale
		wantTheme   Theme
		wantErr     error
		wantRepoHit bool
	}{
		{
			name:        "empty update is rejected",
			upd:         PreferencesUpdate{},
			wantErr:     ErrInvalidPreferences,
			wantRepoHit: false,
		},
		{
			name:        "invalid locale is rejected",
			upd:         PreferencesUpdate{Locale: localePtr("fr")},
			wantErr:     ErrInvalidPreferences,
			wantRepoHit: false,
		},
		{
			name:        "invalid theme is rejected",
			upd:         PreferencesUpdate{Theme: themePtr("pink")},
			wantErr:     ErrInvalidPreferences,
			wantRepoHit: false,
		},
		{
			name:        "valid locale with invalid theme is rejected",
			upd:         PreferencesUpdate{Locale: localePtr(LocaleEN), Theme: themePtr("pink")},
			wantErr:     ErrInvalidPreferences,
			wantRepoHit: false,
		},
		{
			name:        "updates only locale",
			upd:         PreferencesUpdate{Locale: localePtr(LocaleEN)},
			wantLocale:  LocaleEN,
			wantTheme:   ThemeSystem,
			wantRepoHit: true,
		},
		{
			name:        "updates only theme",
			upd:         PreferencesUpdate{Theme: themePtr(ThemeDark)},
			wantLocale:  LocaleDE,
			wantTheme:   ThemeDark,
			wantRepoHit: true,
		},
		{
			name:        "updates both locale and theme",
			upd:         PreferencesUpdate{Locale: localePtr(LocaleEN), Theme: themePtr(ThemeLight)},
			wantLocale:  LocaleEN,
			wantTheme:   ThemeLight,
			wantRepoHit: true,
		},
		{
			name:        "unknown user returns ErrNotFound",
			upd:         PreferencesUpdate{Locale: localePtr(LocaleEN)},
			unknownID:   true,
			wantErr:     ErrNotFound,
			wantRepoHit: true,
		},
		{
			name:        "repository error is wrapped",
			upd:         PreferencesUpdate{Theme: themePtr(ThemeDark)},
			failWith:    errRepo,
			wantErr:     errRepo,
			wantRepoHit: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo := newFakeRepo()
			svc := NewService(repo, nil)
			ctx := context.Background()

			created, err := svc.SignIn(ctx, Identity{Subject: "sub-1", Email: "anna@example.com", Name: "Anna"})
			if err != nil {
				t.Fatalf("SignIn() error = %v", err)
			}
			repo.failWith = tt.failWith

			targetID := created.ID
			if tt.unknownID {
				targetID = uuid.New()
			}

			got, err := svc.UpdatePreferences(ctx, targetID, tt.upd)
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("UpdatePreferences() error = %v, want %v", err, tt.wantErr)
			}
			if (repo.updateCalls > 0) != tt.wantRepoHit {
				t.Errorf("repo.updateCalls = %d, wantRepoHit = %t", repo.updateCalls, tt.wantRepoHit)
			}
			if tt.wantErr != nil {
				return
			}
			if got.Locale != tt.wantLocale {
				t.Errorf("Locale = %q, want %q", got.Locale, tt.wantLocale)
			}
			if got.Theme != tt.wantTheme {
				t.Errorf("Theme = %q, want %q", got.Theme, tt.wantTheme)
			}
			if !got.PreferencesSet {
				t.Error("PreferencesSet = false, want true")
			}
		})
	}
}
