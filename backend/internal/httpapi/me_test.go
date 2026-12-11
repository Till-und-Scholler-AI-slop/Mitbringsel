package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/config"
	"tuolino/internal/user"
)

// fakeUsers returns users from a map. Like the real service, it wraps
// user.ErrNotFound for unknown IDs and user.ErrInvalidIdentity for a
// sign-in without email.
type fakeUsers struct {
	users map[uuid.UUID]user.User
	// err, if set, is returned by every method.
	err error
	// signIns records the identities SignIn was called with.
	signIns []user.Identity
	// updates records the preference updates UpdatePreferences was called with.
	updates []user.PreferencesUpdate
}

// SignIn needs a pointer receiver to record the call. Get keeps its value
// receiver, so a plain fakeUsers still works where only Get is needed.
func (f *fakeUsers) SignIn(_ context.Context, identity user.Identity) (user.User, error) {
	f.signIns = append(f.signIns, identity)
	if f.err != nil {
		return user.User{}, f.err
	}
	if strings.TrimSpace(identity.Email) == "" {
		return user.User{}, fmt.Errorf("sign in: %w", user.ErrInvalidIdentity)
	}
	return user.User{ID: testUserID, Email: identity.Email, DisplayName: identity.Name}, nil
}

func (f fakeUsers) Get(_ context.Context, id uuid.UUID) (user.User, error) {
	if f.err != nil {
		return user.User{}, f.err
	}
	u, ok := f.users[id]
	if !ok {
		return user.User{}, fmt.Errorf("get user: %w", user.ErrNotFound)
	}
	return u, nil
}

func (f *fakeUsers) UpdatePreferences(_ context.Context, id uuid.UUID, upd user.PreferencesUpdate) (user.User, error) {
	f.updates = append(f.updates, upd)
	if f.err != nil {
		return user.User{}, f.err
	}
	if upd.Locale == nil && upd.Theme == nil {
		return user.User{}, fmt.Errorf("%w: no fields to update", user.ErrInvalidPreferences)
	}
	if upd.Locale != nil && !upd.Locale.Valid() {
		return user.User{}, fmt.Errorf("%w: unknown locale %q", user.ErrInvalidPreferences, *upd.Locale)
	}
	if upd.Theme != nil && !upd.Theme.Valid() {
		return user.User{}, fmt.Errorf("%w: unknown theme %q", user.ErrInvalidPreferences, *upd.Theme)
	}
	u, ok := f.users[id]
	if !ok {
		return user.User{}, fmt.Errorf("update preferences: %w", user.ErrNotFound)
	}
	if upd.Locale != nil {
		u.Locale = *upd.Locale
	}
	if upd.Theme != nil {
		u.Theme = *upd.Theme
	}
	u.PreferencesSet = true
	f.users[id] = u
	return u, nil
}

func testUser() user.User {
	return user.User{
		ID:          testUserID,
		Email:       "anna@example.com",
		DisplayName: "Anna Müller",
		AvatarURL:   "https://example.com/anna.png",
		Locale:      user.LocaleDE,
		Theme:       user.ThemeSystem,
		CreatedAt:   time.Date(2026, time.January, 15, 12, 0, 0, 0, time.UTC),
	}
}

func TestMeHandler(t *testing.T) {
	withoutAvatar := testUser()
	withoutAvatar.AvatarURL = ""

	tests := []struct {
		name       string
		users      fakeUsers
		wantStatus int
		wantBody   string
	}{
		{
			name:       "user found",
			users:      fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}},
			wantStatus: http.StatusOK,
			wantBody: `{"avatarUrl":"https://example.com/anna.png","displayName":"Anna Müller",` +
				`"email":"anna@example.com","id":"0190a8c4-0000-7000-8000-000000000001","locale":"de","preferencesSet":false,"theme":"system"}`,
		},
		{
			name:       "user without avatar",
			users:      fakeUsers{users: map[uuid.UUID]user.User{testUserID: withoutAvatar}},
			wantStatus: http.StatusOK,
			wantBody: `{"avatarUrl":null,"displayName":"Anna Müller",` +
				`"email":"anna@example.com","id":"0190a8c4-0000-7000-8000-000000000001","locale":"de","preferencesSet":false,"theme":"system"}`,
		},
		{
			name:       "user deleted while session is valid",
			users:      fakeUsers{},
			wantStatus: http.StatusUnauthorized,
			wantBody:   `{"error":{"code":"UNAUTHENTICATED"}}`,
		},
		{
			name:       "database failure",
			users:      fakeUsers{err: errors.New("connection refused")},
			wantStatus: http.StatusInternalServerError,
			wantBody:   `{"error":{"code":"INTERNAL_ERROR"}}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Puts the user ID into the context the way requireUser does.
			ctx := context.WithValue(context.Background(), userIDKey{}, testUserID)
			req := httptest.NewRequestWithContext(ctx, http.MethodGet, mePath, nil)
			rec := httptest.NewRecorder()

			meHandler(tt.users).ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Errorf("status = %d, want %d", rec.Code, tt.wantStatus)
			}
			if got := strings.TrimSpace(rec.Body.String()); got != tt.wantBody {
				t.Errorf("body = %s, want %s", got, tt.wantBody)
			}
		})
	}
}

// TestNewMeResponse_enumsMatchContract catches a locale or theme added to the
// user domain but not to api/openapi.yaml: the conversion in newMeResponse
// compiles either way, so only this test notices the drift.
func TestNewMeResponse_enumsMatchContract(t *testing.T) {
	for _, locale := range []user.Locale{user.LocaleDE, user.LocaleEN} {
		u := testUser()
		u.Locale = locale
		if got := newMeResponse(u).Locale; !got.Valid() {
			t.Errorf("locale %q is not in the API contract", got)
		}
	}
	for _, theme := range []user.Theme{user.ThemeLight, user.ThemeDark, user.ThemeSystem} {
		u := testUser()
		u.Theme = theme
		if got := newMeResponse(u).Theme; !got.Valid() {
			t.Errorf("theme %q is not in the API contract", got)
		}
	}
}

func TestMeHandler_withoutRequireUser(t *testing.T) {
	users := fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}}
	rec := httptest.NewRecorder()

	meHandler(users).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, mePath, nil))

	if rec.Code != http.StatusInternalServerError {
		t.Errorf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
	}
}

func TestUpdateMeHandler(t *testing.T) {
	tests := []struct {
		name       string
		body       string
		missing    bool
		serviceErr error
		wantStatus int
		wantBody   string
	}{
		{
			name:       "updates only locale",
			body:       `{"locale":"en"}`,
			wantStatus: http.StatusOK,
			wantBody: `{"avatarUrl":"https://example.com/anna.png","displayName":"Anna Müller",` +
				`"email":"anna@example.com","id":"0190a8c4-0000-7000-8000-000000000001","locale":"en","preferencesSet":true,"theme":"system"}`,
		},
		{
			name:       "updates only theme",
			body:       `{"theme":"dark"}`,
			wantStatus: http.StatusOK,
			wantBody: `{"avatarUrl":"https://example.com/anna.png","displayName":"Anna Müller",` +
				`"email":"anna@example.com","id":"0190a8c4-0000-7000-8000-000000000001","locale":"de","preferencesSet":true,"theme":"dark"}`,
		},
		{
			name:       "updates both locale and theme",
			body:       `{"locale":"en","theme":"light"}`,
			wantStatus: http.StatusOK,
			wantBody: `{"avatarUrl":"https://example.com/anna.png","displayName":"Anna Müller",` +
				`"email":"anna@example.com","id":"0190a8c4-0000-7000-8000-000000000001","locale":"en","preferencesSet":true,"theme":"light"}`,
		},
		{
			name:       "empty body object",
			body:       `{}`,
			wantStatus: http.StatusBadRequest,
			wantBody:   `{"error":{"code":"INVALID_REQUEST"}}`,
		},
		{
			name:       "unknown theme",
			body:       `{"theme":"pink"}`,
			wantStatus: http.StatusBadRequest,
			wantBody:   `{"error":{"code":"INVALID_REQUEST"}}`,
		},
		{
			name:       "unknown locale",
			body:       `{"locale":"fr"}`,
			wantStatus: http.StatusBadRequest,
			wantBody:   `{"error":{"code":"INVALID_REQUEST"}}`,
		},
		{
			name:       "malformed JSON",
			body:       `{`,
			wantStatus: http.StatusBadRequest,
			wantBody:   `{"error":{"code":"INVALID_REQUEST"}}`,
		},
		{
			name:       "user deleted while session is valid",
			body:       `{"theme":"dark"}`,
			missing:    true,
			wantStatus: http.StatusUnauthorized,
			wantBody:   `{"error":{"code":"UNAUTHENTICATED"}}`,
		},
		{
			name:       "database failure",
			body:       `{"theme":"dark"}`,
			serviceErr: errors.New("connection refused"),
			wantStatus: http.StatusInternalServerError,
			wantBody:   `{"error":{"code":"INTERNAL_ERROR"}}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			users := &fakeUsers{err: tt.serviceErr}
			if !tt.missing {
				users.users = map[uuid.UUID]user.User{testUserID: testUser()}
			}

			ctx := context.WithValue(context.Background(), userIDKey{}, testUserID)
			req := httptest.NewRequestWithContext(ctx, http.MethodPatch, mePath, strings.NewReader(tt.body))
			rec := httptest.NewRecorder()

			updateMeHandler(users).ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Errorf("status = %d, want %d", rec.Code, tt.wantStatus)
			}
			if got := strings.TrimSpace(rec.Body.String()); got != tt.wantBody {
				t.Errorf("body = %s, want %s", got, tt.wantBody)
			}
		})
	}
}

func TestUpdateMeHandler_withoutRequireUser(t *testing.T) {
	users := &fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}}
	rec := httptest.NewRecorder()

	updateMeHandler(users).ServeHTTP(rec, httptest.NewRequest(http.MethodPatch, mePath, strings.NewReader(`{"theme":"dark"}`)))

	if rec.Code != http.StatusInternalServerError {
		t.Errorf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
	}
}

// TestRouter_me goes through the real router, so it also checks that the
// route exists and requireUser sits in front of it.
func TestRouter_me(t *testing.T) {
	const validToken = "VALID-TOKEN"
	devCookie := sessionCookieName(config.EnvDevelopment)

	tests := []struct {
		name       string
		method     string
		body       string
		cookie     *http.Cookie
		crossSite  bool
		wantStatus int
		wantAllow  string
	}{
		{
			name:       "valid session",
			method:     http.MethodGet,
			cookie:     &http.Cookie{Name: devCookie, Value: validToken},
			wantStatus: http.StatusOK,
		},
		{
			name:       "no cookie",
			method:     http.MethodGet,
			wantStatus: http.StatusUnauthorized,
		},
		{
			name:       "invalid session",
			method:     http.MethodGet,
			cookie:     &http.Cookie{Name: devCookie, Value: "WRONG-TOKEN"},
			wantStatus: http.StatusUnauthorized,
		},
		{
			name:       "patch with valid session",
			method:     http.MethodPatch,
			body:       `{"theme":"dark"}`,
			cookie:     &http.Cookie{Name: devCookie, Value: validToken},
			wantStatus: http.StatusOK,
		},
		{
			name:       "patch without cookie",
			method:     http.MethodPatch,
			body:       `{"theme":"dark"}`,
			wantStatus: http.StatusUnauthorized,
		},
		{
			name:       "patch cross-origin rejected",
			method:     http.MethodPatch,
			body:       `{"theme":"dark"}`,
			cookie:     &http.Cookie{Name: devCookie, Value: validToken},
			crossSite:  true,
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "wrong method",
			method:     http.MethodPost,
			cookie:     &http.Cookie{Name: devCookie, Value: validToken},
			wantStatus: http.StatusMethodNotAllowed,
			wantAllow:  "GET, PATCH",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			router := NewRouter(Deps{
				Env:      config.EnvDevelopment,
				DB:       fakePinger{},
				Sessions: &fakeSessions{fakeValidator: fakeValidator{validToken: validToken}},
				Users:    &fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}},
			})
			req := httptest.NewRequest(tt.method, mePath, strings.NewReader(tt.body))
			if tt.cookie != nil {
				req.AddCookie(tt.cookie)
			}
			if tt.crossSite {
				req.Header.Set("Origin", "https://evil.example")
				req.Header.Set("Sec-Fetch-Site", "cross-site")
			}
			rec := httptest.NewRecorder()

			router.ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Errorf("status = %d, want %d", rec.Code, tt.wantStatus)
			}
			if got := rec.Header().Get("Allow"); got != tt.wantAllow {
				t.Errorf("Allow = %q, want %q", got, tt.wantAllow)
			}
		})
	}
}
