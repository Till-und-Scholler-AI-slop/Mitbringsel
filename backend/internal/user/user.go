// Package user holds the user domain: profiles and sign-in data.
package user

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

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
	// ErrInvalidDisplayName means a chosen display name breaks the rules of
	// normalizeDisplayName.
	ErrInvalidDisplayName = errors.New("invalid display name")
)

// MaxDisplayNameLength is the most characters (runes) a display name of the
// user's own choice may have. Names from Google are not limited.
const MaxDisplayNameLength = 40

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
	// DisplayNameSet is true if the user chose DisplayName themselves; then
	// a sign-in no longer replaces it with the name from Google.
	DisplayNameSet bool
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
	// SetDisplayName stores a validated name of the user's own choice in
	// Unicode NFC and marks it as set, returning ErrNotFound if no user has
	// this ID.
	SetDisplayName(ctx context.Context, id uuid.UUID, name string) (User, error)
	// ResetDisplayName goes back to the name from the login provider,
	// returning ErrNotFound if no user has this ID.
	ResetDisplayName(ctx context.Context, id uuid.UUID) (User, error)
}

// Publisher tells the user's groups that their display name changed, once
// it is stored. The groups only show the name, so a hint is enough. Like
// group.Publisher it lives here, at the consumer, so the service knows
// nothing about WebSockets.
type Publisher interface {
	DisplayNameChanged(ctx context.Context, userID uuid.UUID)
}

// noPublisher is the Publisher for callers without live connections (the
// seed command, tests).
type noPublisher struct{}

func (noPublisher) DisplayNameChanged(context.Context, uuid.UUID) {}

// Service reads users and keeps their profile in sync with the login
// provider.
type Service struct {
	repo Repository
	pub  Publisher
}

// NewService returns a service backed by the given repository. pub may be
// nil; then nobody is told about changes.
func NewService(repo Repository, pub Publisher) *Service {
	if pub == nil {
		pub = noPublisher{}
	}
	return &Service{repo: repo, pub: pub}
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

// SetDisplayName gives the user a name of their own choice, one for all their
// groups. The name is normalised and checked by normalizeDisplayName; the
// groups are told only once it is stored.
func (s *Service) SetDisplayName(ctx context.Context, id uuid.UUID, raw string) (User, error) {
	name, err := normalizeDisplayName(raw)
	if err != nil {
		return User{}, err
	}

	u, err := s.repo.SetDisplayName(ctx, id, name)
	if err != nil {
		return User{}, fmt.Errorf("set display name: %w", err)
	}
	s.pub.DisplayNameChanged(ctx, id)
	return u, nil
}

// ResetDisplayName drops the user's own name and goes back to the name from
// the login provider.
func (s *Service) ResetDisplayName(ctx context.Context, id uuid.UUID) (User, error) {
	u, err := s.repo.ResetDisplayName(ctx, id)
	if err != nil {
		return User{}, fmt.Errorf("reset display name: %w", err)
	}
	s.pub.DisplayNameChanged(ctx, id)
	return u, nil
}

// Format characters that are allowed in a display name: emoji sequences such
// as the family emoji need the zero-width joiner, some scripts (Persian,
// Indic) the non-joiner. All other format characters are invisible tricks
// (zero-width space, byte order mark, bidi overrides).
const (
	zeroWidthNonJoiner = '\u200C'
	zeroWidthJoiner    = '\u200D'
)

// brailleBlank is a symbol that renders as empty space. Braille text may
// contain it, so it is allowed, but it does not make a name visible.
const brailleBlank = '\u2800'

// normalizeDisplayName trims the name, collapses every run of whitespace into
// one space and checks the rules of ADR 0015. Invalid characters are
// rejected, never stripped: the user should see what gets saved. The length
// counts runes after trimming and collapsing. Unicode NFC happens only when
// the database stores the name; the frontend already sends NFC, so the
// count matches what gets stored.
func normalizeDisplayName(raw string) (string, error) {
	// Postgres refuses broken UTF-8; JSON decoding already replaces it, so
	// this only guards other callers.
	if !utf8.ValidString(raw) {
		return "", fmt.Errorf("%w: not valid UTF-8", ErrInvalidDisplayName)
	}
	// strings.Fields splits at any Unicode whitespace and drops the empty
	// parts, so joining with one space trims and collapses in one go.
	name := strings.Join(strings.Fields(raw), " ")

	n := utf8.RuneCountInString(name)
	if n == 0 {
		return "", fmt.Errorf("%w: empty", ErrInvalidDisplayName)
	}
	if n > MaxDisplayNameLength {
		return "", fmt.Errorf("%w: %d characters, at most %d allowed", ErrInvalidDisplayName, n, MaxDisplayNameLength)
	}

	visible := false
	for _, r := range name {
		switch {
		// Other_Default_Ignorable_Code_Point holds the filler letters
		// (Hangul filler and friends) that render as nothing, but not the
		// variation selectors that emoji such as "❤️" need.
		case unicode.Is(unicode.Cc, r),
			unicode.Is(unicode.Cf, r) && r != zeroWidthNonJoiner && r != zeroWidthJoiner,
			unicode.Is(unicode.Other_Default_Ignorable_Code_Point, r):
			return "", fmt.Errorf("%w: invisible or control character %U", ErrInvalidDisplayName, r)
		case r != brailleBlank && unicode.In(r, unicode.L, unicode.N, unicode.S, unicode.P):
			visible = true
		}
	}
	// Combining marks or joiners alone render as nothing (or as a dotted
	// circle), so at least one character must stand on its own.
	if !visible {
		return "", fmt.Errorf("%w: no visible character", ErrInvalidDisplayName)
	}
	return name, nil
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
