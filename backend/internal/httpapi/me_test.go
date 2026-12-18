package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/config"
	"tuolino/internal/httpapi/apigen"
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
	// displayNames records the names SetDisplayName was called with.
	displayNames []string
	// resets counts the calls of ResetDisplayName.
	resets int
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

// SetDisplayName stores the name as is; the service rules are tested in the
// user package. Callers set err to simulate a rejected name.
func (f *fakeUsers) SetDisplayName(_ context.Context, id uuid.UUID, name string) (user.User, error) {
	f.displayNames = append(f.displayNames, name)
	return f.changeUser(id, func(u *user.User) {
		u.DisplayName = name
		u.DisplayNameSet = true
	})
}

func (f *fakeUsers) ResetDisplayName(_ context.Context, id uuid.UUID) (user.User, error) {
	f.resets++
	return f.changeUser(id, func(u *user.User) {
		u.DisplayName = "Anna Google"
		u.DisplayNameSet = false
	})
}

func (f *fakeUsers) changeUser(id uuid.UUID, change func(*user.User)) (user.User, error) {
	if f.err != nil {
		return user.User{}, f.err
	}
	u, ok := f.users[id]
	if !ok {
		return user.User{}, fmt.Errorf("change user: %w", user.ErrNotFound)
	}
	change(&u)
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
			wantBody: `{"avatarUrl":"https://example.com/anna.png","displayName":"Anna Müller","displayNameSet":false,` +
				`"email":"anna@example.com","features":{"recipes":true},"id":"0190a8c4-0000-7000-8000-000000000001","locale":"de","preferencesSet":false,"theme":"system"}`,
		},
		{
			name:       "user without avatar",
			users:      fakeUsers{users: map[uuid.UUID]user.User{testUserID: withoutAvatar}},
			wantStatus: http.StatusOK,
			wantBody: `{"avatarUrl":null,"displayName":"Anna Müller","displayNameSet":false,` +
				`"email":"anna@example.com","features":{"recipes":true},"id":"0190a8c4-0000-7000-8000-000000000001","locale":"de","preferencesSet":false,"theme":"system"}`,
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

			meHandler(tt.users, config.EnvDevelopment).ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Errorf("status = %d, want %d", rec.Code, tt.wantStatus)
			}
			if got := strings.TrimSpace(rec.Body.String()); got != tt.wantBody {
				t.Errorf("body = %s, want %s", got, tt.wantBody)
			}
		})
	}
}

// TestNewMeResponse_enumsMatchContract catches a locale or theme added only on
// one side (user domain or api/openapi.yaml): the conversions in newMeResponse
// and updateMeHandler compile either way, so only this test notices the drift.
func TestNewMeResponse_enumsMatchContract(t *testing.T) {
	for _, locale := range []user.Locale{user.LocaleDE, user.LocaleEN} {
		u := testUser()
		u.Locale = locale
		if got := newMeResponse(u, config.EnvDevelopment).Locale; !got.Valid() {
			t.Errorf("locale %q is not in the API contract", got)
		}
	}
	for _, locale := range []apigen.Locale{apigen.LocaleDe, apigen.LocaleEn} {
		if !user.Locale(locale).Valid() {
			t.Errorf("contract locale %q is not valid in the user domain", locale)
		}
	}
	for _, theme := range []user.Theme{user.ThemeLight, user.ThemeDark, user.ThemeSystem} {
		u := testUser()
		u.Theme = theme
		if got := newMeResponse(u, config.EnvDevelopment).Theme; !got.Valid() {
			t.Errorf("theme %q is not in the API contract", got)
		}
	}
	for _, theme := range []apigen.Theme{apigen.ThemeLight, apigen.ThemeDark, apigen.ThemeSystem} {
		if !user.Theme(theme).Valid() {
			t.Errorf("contract theme %q is not valid in the user domain", theme)
		}
	}
}

func TestMeHandler_withoutRequireUser(t *testing.T) {
	users := fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}}
	rec := httptest.NewRecorder()

	meHandler(users, config.EnvDevelopment).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, mePath, nil))

	if rec.Code != http.StatusInternalServerError {
		t.Errorf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
	}
}

// TestMe_recipesFeature goes through the real router of each environment:
// every route that answers with the profile says whether recipes are on,
// and the flag matches whether the recipe routes exist. Both come from
// recipesEnabled, so the client never shows an entry to a 404.
func TestMe_recipesFeature(t *testing.T) {
	meRoutes := []struct{ method, path, body string }{
		{http.MethodGet, mePath, ""},
		{http.MethodPatch, mePath, `{"theme":"dark"}`},
		{http.MethodPut, displayNamePath, `{"displayName":"Annchen"}`},
		{http.MethodDelete, displayNamePath, ""},
	}

	for _, tt := range []struct {
		env  config.Env
		want bool
	}{
		{config.EnvDevelopment, true},
		{config.EnvStaging, true},
		{config.EnvProduction, false},
	} {
		t.Run(string(tt.env), func(t *testing.T) {
			router := NewRouter(recipeDeps(tt.env, &fakeRecipes{recipe: testRecipe()}))

			for _, route := range meRoutes {
				rec := sendRecipeRequest(router, tt.env, route.method, route.path, route.body)
				if rec.Code != http.StatusOK {
					t.Fatalf("%s %s: status = %d, want 200", route.method, route.path, rec.Code)
				}
				var me apigen.Me
				if err := json.Unmarshal(rec.Body.Bytes(), &me); err != nil {
					t.Fatalf("%s %s: decode: %v", route.method, route.path, err)
				}
				if me.Features.Recipes != tt.want {
					t.Errorf("%s %s: features.recipes = %v, want %v", route.method, route.path, me.Features.Recipes, tt.want)
				}
			}

			rec := sendRecipeRequest(router, tt.env, http.MethodGet, recipePathFor(), "")
			if routed := rec.Code == http.StatusOK; routed != tt.want {
				t.Errorf("GET recipe: status = %d, routed = %v, want %v like features.recipes", rec.Code, routed, tt.want)
			}
		})
	}
}

func TestUpdateMeHandler(t *testing.T) {
	localePtr := func(l user.Locale) *user.Locale { return &l }
	themePtr := func(th user.Theme) *user.Theme { return &th }

	tests := []struct {
		name       string
		body       string
		serviceErr error
		wantUpdate *user.PreferencesUpdate
		wantStatus int
		wantBody   string
	}{
		{
			name:       "updates only locale",
			body:       `{"locale":"en"}`,
			wantUpdate: &user.PreferencesUpdate{Locale: localePtr(user.LocaleEN)},
			wantStatus: http.StatusOK,
			wantBody: `{"avatarUrl":"https://example.com/anna.png","displayName":"Anna Müller","displayNameSet":false,` +
				`"email":"anna@example.com","features":{"recipes":true},"id":"0190a8c4-0000-7000-8000-000000000001","locale":"en","preferencesSet":true,"theme":"system"}`,
		},
		{
			name:       "updates only theme",
			body:       `{"theme":"dark"}`,
			wantUpdate: &user.PreferencesUpdate{Theme: themePtr(user.ThemeDark)},
			wantStatus: http.StatusOK,
			wantBody: `{"avatarUrl":"https://example.com/anna.png","displayName":"Anna Müller","displayNameSet":false,` +
				`"email":"anna@example.com","features":{"recipes":true},"id":"0190a8c4-0000-7000-8000-000000000001","locale":"de","preferencesSet":true,"theme":"dark"}`,
		},
		{
			name:       "updates both locale and theme",
			body:       `{"locale":"en","theme":"light"}`,
			wantUpdate: &user.PreferencesUpdate{Locale: localePtr(user.LocaleEN), Theme: themePtr(user.ThemeLight)},
			wantStatus: http.StatusOK,
			wantBody: `{"avatarUrl":"https://example.com/anna.png","displayName":"Anna Müller","displayNameSet":false,` +
				`"email":"anna@example.com","features":{"recipes":true},"id":"0190a8c4-0000-7000-8000-000000000001","locale":"en","preferencesSet":true,"theme":"light"}`,
		},
		{
			name:       "empty body object",
			body:       `{}`,
			serviceErr: fmt.Errorf("%w: no fields to update", user.ErrInvalidPreferences),
			wantUpdate: &user.PreferencesUpdate{},
			wantStatus: http.StatusBadRequest,
			wantBody:   `{"error":{"code":"INVALID_REQUEST"}}`,
		},
		{
			name:       "unknown theme",
			body:       `{"theme":"pink"}`,
			serviceErr: fmt.Errorf("%w: unknown theme", user.ErrInvalidPreferences),
			wantUpdate: &user.PreferencesUpdate{Theme: themePtr("pink")},
			wantStatus: http.StatusBadRequest,
			wantBody:   `{"error":{"code":"INVALID_REQUEST"}}`,
		},
		{
			name:       "malformed JSON",
			body:       `{`,
			wantUpdate: nil,
			wantStatus: http.StatusBadRequest,
			wantBody:   `{"error":{"code":"INVALID_REQUEST"}}`,
		},
		{
			name:       "user deleted while session is valid",
			body:       `{"theme":"dark"}`,
			serviceErr: fmt.Errorf("update preferences: %w", user.ErrNotFound),
			wantUpdate: &user.PreferencesUpdate{Theme: themePtr(user.ThemeDark)},
			wantStatus: http.StatusUnauthorized,
			wantBody:   `{"error":{"code":"UNAUTHENTICATED"}}`,
		},
		{
			name:       "database failure",
			body:       `{"theme":"dark"}`,
			serviceErr: errors.New("connection refused"),
			wantUpdate: &user.PreferencesUpdate{Theme: themePtr(user.ThemeDark)},
			wantStatus: http.StatusInternalServerError,
			wantBody:   `{"error":{"code":"INTERNAL_ERROR"}}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			users := &fakeUsers{
				users: map[uuid.UUID]user.User{testUserID: testUser()},
				err:   tt.serviceErr,
			}

			ctx := context.WithValue(context.Background(), userIDKey{}, testUserID)
			req := httptest.NewRequestWithContext(ctx, http.MethodPatch, mePath, strings.NewReader(tt.body))
			rec := httptest.NewRecorder()

			updateMeHandler(users, config.EnvDevelopment).ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Errorf("status = %d, want %d", rec.Code, tt.wantStatus)
			}
			if got := strings.TrimSpace(rec.Body.String()); got != tt.wantBody {
				t.Errorf("body = %s, want %s", got, tt.wantBody)
			}
			if tt.wantUpdate == nil {
				if len(users.updates) != 0 {
					t.Errorf("updates = %+v, want none", users.updates)
				}
				return
			}
			if len(users.updates) != 1 {
				t.Fatalf("len(updates) = %d, want 1", len(users.updates))
			}
			assertPreferencesUpdate(t, users.updates[0], *tt.wantUpdate)
		})
	}
}

func assertPreferencesUpdate(t *testing.T, got, want user.PreferencesUpdate) {
	t.Helper()
	if !equalOpt(got.Locale, want.Locale) {
		t.Errorf("Locale = %v, want %v", optStr(got.Locale), optStr(want.Locale))
	}
	if !equalOpt(got.Theme, want.Theme) {
		t.Errorf("Theme = %v, want %v", optStr(got.Theme), optStr(want.Theme))
	}
}

func equalOpt[T ~string](a, b *T) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func optStr[T ~string](p *T) string {
	if p == nil {
		return "<nil>"
	}
	return string(*p)
}

func TestUpdateMeHandler_withoutRequireUser(t *testing.T) {
	users := &fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}}
	rec := httptest.NewRecorder()

	updateMeHandler(users, config.EnvDevelopment).ServeHTTP(rec, httptest.NewRequest(http.MethodPatch, mePath, strings.NewReader(`{"theme":"dark"}`)))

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
			wantAllow:  "GET, PATCH, DELETE",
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
