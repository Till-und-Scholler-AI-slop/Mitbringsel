// Package user holds the user domain: profiles and sign-in data.
package user

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
)

// Locale is the language the user chose for the UI.
type Locale string

const (
	LocaleDE Locale = "de"
	LocaleEN Locale = "en"
)

// Valid reports whether l is one of the supported locales.
func (l Locale) Valid() bool {
	return l == LocaleDE || l == LocaleEN
}

// Theme is the colour scheme the user chose for the UI.
type Theme string

const (
	ThemeLight  Theme = "light"
	ThemeDark   Theme = "dark"
	ThemeSystem Theme = "system"
)

// Valid reports whether t is one of the supported themes.
func (t Theme) Valid() bool {
	return t == ThemeLight || t == ThemeDark || t == ThemeSystem
}

var (
	// ErrNotFound means no user has the requested ID.
	ErrNotFound = errors.New("user not found")
	// ErrInvalidIdentity means a login provider sent data we cannot use to
	// identify a person.
	ErrInvalidIdentity = errors.New("invalid identity")
	// ErrInvalidPreferences means no preference field was given or a value is
	// outside the allowed set.
	ErrInvalidPreferences = errors.New("invalid preferences")
)

// User is a stored user. The Google subject is left out on purpose: only the
// sign-in needs it, so it can never end up in an API response by accident.
type User struct {
	ID          uuid.UUID
	Email       string
	DisplayName string
	// AvatarURL is empty if the user has no avatar.
	AvatarURL      string
	Locale         Locale
	Theme          Theme
	PreferencesSet bool
	CreatedAt      time.Time
}

// PreferencesUpdate changes a user's UI preferences. A nil field keeps the
// stored value; at least one field must be set.
type PreferencesUpdate struct {
	Locale *Locale
	Theme  *Theme
}

// Identity is what a login provider tells us about a person.
type Identity struct {
	// Subject is Google's stable account ID ("sub"). Unlike the email
	// address it never changes, so it is the key for finding the user.
	Subject   string
	Email     string
	Name      string
	AvatarURL string

	// nameGiven is set by the service: it is true if the provider sent a
	// name, false if Name is only the fallback made from the email. Only
	// the repositories read it, so it stays unexported.
	nameGiven bool
}

// devSubjectPrefix keeps dev users apart from real accounts: Google subjects
// are plain digits and never start with it.
const devSubjectPrefix = "dev:"

// DevSubject returns the subject of the dev user with this email. The dev
// login and the seed data both use it, so they find the same users. The email
// is trimmed, so " anna@example.com" and "anna@example.com" are one user.
func DevSubject(email string) string {
	return devSubjectPrefix + strings.TrimSpace(email)
}

// Repository stores users. It lives here, at the consumer, so the service
// does not depend on pgx or sqlc and can be tested with a fake.
type Repository interface {
	// Get returns ErrNotFound if no user has this ID.
	Get(ctx context.Context, id uuid.UUID) (User, error)
	// UpsertByGoogleSub creates the user or updates email, name and avatar
	// of the user with the same subject. Locale and theme stay untouched.
	// An existing user keeps their name if the identity came without one.
	UpsertByGoogleSub(ctx context.Context, identity Identity) (User, error)
	// UpdatePreferences changes the non-nil fields and marks preferences as
	// set, returning ErrNotFound if no user has this ID.
	UpdatePreferences(ctx context.Context, id uuid.UUID, upd PreferencesUpdate) (User, error)
}

// Service reads users and keeps their profile in sync with the login
// provider.
type Service struct {
	repo Repository
}

// NewService returns a service backed by the given repository.
func NewService(repo Repository) *Service {
	return &Service{repo: repo}
}

// Get returns the user with the given ID, or an error wrapping ErrNotFound.
func (s *Service) Get(ctx context.Context, id uuid.UUID) (User, error) {
	u, err := s.repo.Get(ctx, id)
	if err != nil {
		return User{}, fmt.Errorf("get user: %w", err)
	}
	return u, nil
}

// UpdatePreferences updates the user's locale and/or theme and marks their
// preferences as saved. At least one field must be set and valid.
func (s *Service) UpdatePreferences(ctx context.Context, id uuid.UUID, upd PreferencesUpdate) (User, error) {
	if upd.Locale == nil && upd.Theme == nil {
		return User{}, fmt.Errorf("%w: no fields to update", ErrInvalidPreferences)
	}
	if upd.Locale != nil && !upd.Locale.Valid() {
		return User{}, fmt.Errorf("%w: unknown locale %q", ErrInvalidPreferences, *upd.Locale)
	}
	if upd.Theme != nil && !upd.Theme.Valid() {
		return User{}, fmt.Errorf("%w: unknown theme %q", ErrInvalidPreferences, *upd.Theme)
	}

	u, err := s.repo.UpdatePreferences(ctx, id, upd)
	if err != nil {
		return User{}, fmt.Errorf("update preferences: %w", err)
	}
	return u, nil
}

// SignIn creates the user on first login and refreshes their profile on
// every later one.
func (s *Service) SignIn(ctx context.Context, identity Identity) (User, error) {
	identity, err := normalizeIdentity(identity)
	if err != nil {
		return User{}, err
	}

	u, err := s.repo.UpsertByGoogleSub(ctx, identity)
	if err != nil {
		return User{}, fmt.Errorf("upsert user: %w", err)
	}
	return u, nil
}

// normalizeIdentity trims all fields and fills in a display name if the
// provider sent none, because the UI always needs something to show. It
// remembers in nameGiven whether the name is the provider's or the fallback.
func normalizeIdentity(identity Identity) (Identity, error) {
	identity.Subject = strings.TrimSpace(identity.Subject)
	identity.Email = strings.TrimSpace(identity.Email)
	identity.Name = strings.TrimSpace(identity.Name)
	identity.AvatarURL = strings.TrimSpace(identity.AvatarURL)

	if identity.Subject == "" {
		return Identity{}, fmt.Errorf("%w: subject is empty", ErrInvalidIdentity)
	}
	if identity.Email == "" {
		return Identity{}, fmt.Errorf("%w: email is empty", ErrInvalidIdentity)
	}

	identity.nameGiven = identity.Name != ""
	if !identity.nameGiven {
		// strings.Cut splits at the first "@". Without one, local is the
		// whole address, which is still a usable name.
		local, _, _ := strings.Cut(identity.Email, "@")
		identity.Name = local
	}
	return identity, nil
}
