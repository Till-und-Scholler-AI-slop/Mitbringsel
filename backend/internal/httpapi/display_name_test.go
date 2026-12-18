package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"

	"tuolino/internal/config"
	"tuolino/internal/user"
)

const annaJSON = `"email":"anna@example.com","features":{"recipes":true},"id":"0190a8c4-0000-7000-8000-000000000001","locale":"de","preferencesSet":false,"theme":"system"}`

func TestSetDisplayNameHandler(t *testing.T) {
	tests := []struct {
		name       string
		body       string
		serviceErr error
		// wantName is the name the service gets; nil means no call.
		wantName   *string
		wantStatus int
		wantBody   string
	}{
		{
			name:       "sets the name",
			body:       `{"displayName":"Annchen"}`,
			wantName:   ptr("Annchen"),
			wantStatus: http.StatusOK,
			wantBody:   `{"avatarUrl":"https://example.com/anna.png","displayName":"Annchen","displayNameSet":true,` + annaJSON,
		},
		{
			name:       "invalid name",
			body:       `{"displayName":"   "}`,
			serviceErr: fmt.Errorf("%w: empty", user.ErrInvalidDisplayName),
			wantName:   ptr("   "),
			wantStatus: http.StatusBadRequest,
			wantBody:   `{"error":{"code":"DISPLAY_NAME_INVALID"}}`,
		},
		{
			// Like a group without a name: the empty name is what the
			// service rejects.
			name:       "missing field",
			body:       `{}`,
			serviceErr: fmt.Errorf("%w: empty", user.ErrInvalidDisplayName),
			wantName:   ptr(""),
			wantStatus: http.StatusBadRequest,
			wantBody:   `{"error":{"code":"DISPLAY_NAME_INVALID"}}`,
		},
		{
			name:       "malformed JSON",
			body:       `{"displayName":`,
			wantStatus: http.StatusBadRequest,
			wantBody:   `{"error":{"code":"INVALID_REQUEST"}}`,
		},
		{
			name:       "name is not a string",
			body:       `{"displayName":42}`,
			wantStatus: http.StatusBadRequest,
			wantBody:   `{"error":{"code":"INVALID_REQUEST"}}`,
		},
		{
			name:       "user deleted while session is valid",
			body:       `{"displayName":"Annchen"}`,
			serviceErr: fmt.Errorf("set display name: %w", user.ErrNotFound),
			wantName:   ptr("Annchen"),
			wantStatus: http.StatusUnauthorized,
			wantBody:   `{"error":{"code":"UNAUTHENTICATED"}}`,
		},
		{
			name:       "database failure",
			body:       `{"displayName":"Annchen"}`,
			serviceErr: errors.New("connection refused"),
			wantName:   ptr("Annchen"),
			wantStatus: http.StatusInternalServerError,
			wantBody:   `{"error":{"code":"INTERNAL_ERROR"}}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			users := &fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}, err: tt.serviceErr}
			ctx := context.WithValue(context.Background(), userIDKey{}, testUserID)
			req := httptest.NewRequestWithContext(ctx, http.MethodPut, displayNamePath, strings.NewReader(tt.body))
			rec := httptest.NewRecorder()

			setDisplayNameHandler(users, config.EnvDevelopment).ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Errorf("status = %d, want %d", rec.Code, tt.wantStatus)
			}
			if got := strings.TrimSpace(rec.Body.String()); got != tt.wantBody {
				t.Errorf("body = %s, want %s", got, tt.wantBody)
			}
			// A body that does not decode never reaches the service.
			var wantCalls []string
			if tt.wantName != nil {
				wantCalls = []string{*tt.wantName}
			}
			if !slices.Equal(users.displayNames, wantCalls) {
				t.Errorf("service got %q, want %q", users.displayNames, wantCalls)
			}
		})
	}
}

func TestResetDisplayNameHandler(t *testing.T) {
	custom := testUser()
	custom.DisplayName = "Annchen"
	custom.DisplayNameSet = true

	tests := []struct {
		name       string
		serviceErr error
		wantStatus int
		wantBody   string
	}{
		{
			name:       "resets the name",
			wantStatus: http.StatusOK,
			wantBody:   `{"avatarUrl":"https://example.com/anna.png","displayName":"Anna Google","displayNameSet":false,` + annaJSON,
		},
		{
			name:       "user deleted while session is valid",
			serviceErr: fmt.Errorf("reset display name: %w", user.ErrNotFound),
			wantStatus: http.StatusUnauthorized,
			wantBody:   `{"error":{"code":"UNAUTHENTICATED"}}`,
		},
		{
			name:       "database failure",
			serviceErr: errors.New("connection refused"),
			wantStatus: http.StatusInternalServerError,
			wantBody:   `{"error":{"code":"INTERNAL_ERROR"}}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			users := &fakeUsers{users: map[uuid.UUID]user.User{testUserID: custom}, err: tt.serviceErr}
			ctx := context.WithValue(context.Background(), userIDKey{}, testUserID)
			req := httptest.NewRequestWithContext(ctx, http.MethodDelete, displayNamePath, nil)
			rec := httptest.NewRecorder()

			resetDisplayNameHandler(users, config.EnvDevelopment).ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Errorf("status = %d, want %d", rec.Code, tt.wantStatus)
			}
			if got := strings.TrimSpace(rec.Body.String()); got != tt.wantBody {
				t.Errorf("body = %s, want %s", got, tt.wantBody)
			}
			if users.resets != 1 {
				t.Errorf("service resets = %d, want 1", users.resets)
			}
		})
	}
}

func TestDisplayNameHandlers_withoutRequireUser(t *testing.T) {
	users := &fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}}
	for name, h := range map[string]http.HandlerFunc{
		"set":   setDisplayNameHandler(users, config.EnvDevelopment),
		"reset": resetDisplayNameHandler(users, config.EnvDevelopment),
	} {
		t.Run(name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, displayNamePath, strings.NewReader(`{"displayName":"A"}`)))
			if rec.Code != http.StatusInternalServerError {
				t.Errorf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
			}
		})
	}
}

// TestRouter_displayName goes through the real router: the routes exist,
// sit behind requireUser and the CSRF check.
func TestRouter_displayName(t *testing.T) {
	const validToken = "VALID-TOKEN"
	devCookie := sessionCookieName(config.EnvDevelopment)

	tests := []struct {
		name       string
		method     string
		noCookie   bool
		crossSite  bool
		wantStatus int
		wantAllow  string
	}{
		{name: "put with valid session", method: http.MethodPut, wantStatus: http.StatusOK},
		{name: "delete with valid session", method: http.MethodDelete, wantStatus: http.StatusOK},
		{name: "put without cookie", method: http.MethodPut, noCookie: true, wantStatus: http.StatusUnauthorized},
		{name: "delete without cookie", method: http.MethodDelete, noCookie: true, wantStatus: http.StatusUnauthorized},
		{name: "put cross-origin rejected", method: http.MethodPut, crossSite: true, wantStatus: http.StatusForbidden},
		{name: "delete cross-origin rejected", method: http.MethodDelete, crossSite: true, wantStatus: http.StatusForbidden},
		{name: "wrong method", method: http.MethodPatch, wantStatus: http.StatusMethodNotAllowed, wantAllow: "PUT, DELETE"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			router := NewRouter(Deps{
				Env:      config.EnvDevelopment,
				DB:       fakePinger{},
				Sessions: &fakeSessions{fakeValidator: fakeValidator{validToken: validToken}},
				Users:    &fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}},
			})
			req := httptest.NewRequest(tt.method, displayNamePath, strings.NewReader(`{"displayName":"Annchen"}`))
			if !tt.noCookie {
				req.AddCookie(&http.Cookie{Name: devCookie, Value: validToken})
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

// fakeGroupIDs returns fixed group IDs, or err.
type fakeGroupIDs struct {
	ids []uuid.UUID
	err error
	// asked records whose groups were listed.
	asked []uuid.UUID
}

func (f *fakeGroupIDs) GroupIDs(_ context.Context, userID uuid.UUID) ([]uuid.UUID, error) {
	f.asked = append(f.asked, userID)
	return f.ids, f.err
}

func TestUserBroadcaster_DisplayNameChanged(t *testing.T) {
	otherGroup := uuid.MustParse("0190a8c4-0000-7000-8000-0000000000a2")

	tests := []struct {
		name      string
		groups    *fakeGroupIDs
		wantCalls []string
	}{
		{
			name:   "one groupChanged per group",
			groups: &fakeGroupIDs{ids: []uuid.UUID{testGroupID, otherGroup}},
			wantCalls: []string{
				"Broadcast " + testGroupID.String(),
				"Broadcast " + otherGroup.String(),
			},
		},
		{name: "no groups, no message", groups: &fakeGroupIDs{ids: []uuid.UUID{}}},
		{name: "listing fails, no message", groups: &fakeGroupIDs{err: errors.New("connection refused")}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			hub := &fakeHub{}
			b := NewUserBroadcaster(tt.groups, &Broadcaster{hub: hub})

			b.DisplayNameChanged(context.Background(), testUserID)

			if !slices.Equal(tt.groups.asked, []uuid.UUID{testUserID}) {
				t.Errorf("groups listed for %v, want [%v]", tt.groups.asked, testUserID)
			}
			requireCalls(t, hub, tt.wantCalls...)
			for i, sent := range hub.sent {
				top, payload := decodeMessage(t, sent.msg)
				requireKeys(t, "payload", payload, "actorId", "groupId")
				requireString(t, "type", top["type"], "groupChanged")
				requireString(t, "actorId", payload["actorId"], testUserID.String())
				requireString(t, "groupId", payload["groupId"], tt.groups.ids[i].String())
			}
		})
	}
}

// The groups are looked up even if the request was cancelled right after the
// name was stored.
func TestUserBroadcaster_DisplayNameChanged_cancelledRequest(t *testing.T) {
	hub := &fakeHub{}
	groups := &ctxCheckingGroups{}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	NewUserBroadcaster(groups, &Broadcaster{hub: hub}).DisplayNameChanged(ctx, testUserID)

	requireCalls(t, hub, "Broadcast "+testGroupID.String())
}

// ctxCheckingGroups fails like a database query on a cancelled context.
type ctxCheckingGroups struct{}

func (ctxCheckingGroups) GroupIDs(ctx context.Context, _ uuid.UUID) ([]uuid.UUID, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return []uuid.UUID{testGroupID}, nil
}
