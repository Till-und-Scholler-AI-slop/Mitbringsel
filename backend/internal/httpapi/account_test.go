package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/account"
	"tuolino/internal/config"
	"tuolino/internal/group"
	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/user"
)

const accountToken = "ACCOUNT-TOKEN"

var (
	testSuccessorID = uuid.MustParse("0190a8c4-0000-7000-8000-000000000003")
	testSoloID      = uuid.MustParse("0190a8c4-0000-7000-8000-0000000000a2")
	testLeaveID     = uuid.MustParse("0190a8c4-0000-7000-8000-0000000000a3")
)

// fakeAccounts returns the configured preview or error and records what the
// handler passed on.
type fakeAccounts struct {
	preview account.Preview
	err     error

	previews []uuid.UUID
	deletes  []account.Request
	// deletedBy is the user of each Delete call.
	deletedBy []uuid.UUID
}

func (f *fakeAccounts) Preview(_ context.Context, userID uuid.UUID) (account.Preview, error) {
	f.previews = append(f.previews, userID)
	return f.preview, f.err
}

func (f *fakeAccounts) Delete(_ context.Context, userID uuid.UUID, req account.Request) error {
	f.deletedBy = append(f.deletedBy, userID)
	f.deletes = append(f.deletes, req)
	return f.err
}

// accountRequest sends a request through the real router, so routing, the
// cross-origin check, requireUser and the handler run together. withSession
// false sends no cookie.
func accountRequest(t *testing.T, accounts AccountService, method, path, body string, withSession bool, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	return accountRequestRenewed(t, accounts, time.Time{}, method, path, body, withSession, headers)
}

// accountRequestRenewed is accountRequest where the session validation
// reports a renewal until renewedUntil (zero: none).
func accountRequestRenewed(t *testing.T, accounts AccountService, renewedUntil time.Time, method, path, body string, withSession bool, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	router := NewRouter(Deps{
		Env:      config.EnvDevelopment,
		DB:       fakePinger{},
		Sessions: &fakeSessions{fakeValidator: fakeValidator{validToken: accountToken, renewedUntil: renewedUntil}},
		Users:    &fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}},
		Accounts: accounts,
	})
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if withSession {
		req.AddCookie(&http.Cookie{Name: testCookieName, Value: accountToken})
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func testDeletionPreview() account.Preview {
	return account.Preview{
		Transfers: []account.Transfer{{
			Group:     group.Group{ID: testGroupID, Name: "WG Kaiserstraße"},
			ListCount: 4,
			Members: []group.Member{
				{UserID: testSuccessorID, DisplayName: "Ben", AvatarURL: "https://example.com/b.png", Role: group.RoleAdmin, JoinedAt: groupTime},
				{UserID: testMemberID, DisplayName: "Cloé", Role: group.RoleMember, JoinedAt: groupTime},
			},
			Suggested: testSuccessorID,
		}},
		Deletions: []account.SoloGroup{{Group: group.Group{ID: testSoloID, Name: "Solo"}, ListCount: 1}},
		Leaves:    []account.Leave{{Group: group.Group{ID: testLeaveID, Name: "Bens Haushalt"}, Role: group.RoleMember}},
	}
}

func TestDeletionPreviewHandler(t *testing.T) {
	t.Run("all three kinds with UTC timestamps", func(t *testing.T) {
		accounts := &fakeAccounts{preview: testDeletionPreview()}

		rec := accountRequest(t, accounts, http.MethodGet, deletionPreviewPath, "", true, nil)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, body %s", rec.Code, rec.Body)
		}
		requireUTCTimestamps(t, rec.Body.Bytes())
		var got apigen.AccountDeletionPreview
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("decode body %s: %v", rec.Body, err)
		}
		if len(got.Transfers) != 1 {
			t.Fatalf("transfers = %+v, want 1", got.Transfers)
		}
		tr := got.Transfers[0]
		if tr.GroupID != testGroupID || tr.GroupName != "WG Kaiserstraße" || tr.ListCount != 4 || tr.SuggestedSuccessorID != testSuccessorID {
			t.Errorf("transfer = %+v", tr)
		}
		if len(tr.Members) != 2 || tr.Members[0].UserID != testSuccessorID || tr.Members[0].Role != apigen.Role(group.RoleAdmin) ||
			tr.Members[0].AvatarURL == nil || tr.Members[1].AvatarURL != nil {
			t.Errorf("members = %+v", tr.Members)
		}
		if want := []apigen.DeletionGroup{{GroupID: testSoloID, GroupName: "Solo", ListCount: 1}}; !reflect.DeepEqual(got.Deletions, want) {
			t.Errorf("deletions = %+v, want %+v", got.Deletions, want)
		}
		if want := []apigen.DeletionLeave{{GroupID: testLeaveID, GroupName: "Bens Haushalt", Role: apigen.Role(group.RoleMember)}}; !reflect.DeepEqual(got.Leaves, want) {
			t.Errorf("leaves = %+v, want %+v", got.Leaves, want)
		}
		if len(accounts.previews) != 1 || accounts.previews[0] != testUserID {
			t.Errorf("Preview called with %v, want the logged-in user", accounts.previews)
		}
	})

	t.Run("no groups gives empty arrays, not null", func(t *testing.T) {
		rec := accountRequest(t, &fakeAccounts{}, http.MethodGet, deletionPreviewPath, "", true, nil)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d", rec.Code)
		}
		if got, want := strings.TrimSpace(rec.Body.String()), `{"deletions":[],"leaves":[],"transfers":[]}`; got != want {
			t.Errorf("body = %s, want %s", got, want)
		}
	})

	t.Run("no session", func(t *testing.T) {
		accounts := &fakeAccounts{}
		rec := accountRequest(t, accounts, http.MethodGet, deletionPreviewPath, "", false, nil)

		if rec.Code != http.StatusUnauthorized {
			t.Errorf("status = %d, want 401", rec.Code)
		}
		if len(accounts.previews) != 0 {
			t.Errorf("service was called without a session")
		}
	})

	t.Run("service failure", func(t *testing.T) {
		rec := accountRequest(t, &fakeAccounts{err: errors.New("connection refused")}, http.MethodGet, deletionPreviewPath, "", true, nil)

		if rec.Code != http.StatusInternalServerError || strings.TrimSpace(rec.Body.String()) != errorBody("INTERNAL_ERROR") {
			t.Errorf("status = %d, body %s", rec.Code, rec.Body)
		}
	})
}

func TestDeleteMeHandler(t *testing.T) {
	validBody := fmt.Sprintf(`{"successors":[{"groupId":%q,"userId":%q}],"deleteGroupIds":[%q]}`,
		testGroupID, testSuccessorID, testSoloID)

	t.Run("deletes and clears the cookie", func(t *testing.T) {
		accounts := &fakeAccounts{}

		rec := accountRequest(t, accounts, http.MethodDelete, mePath, validBody, true, nil)

		if rec.Code != http.StatusNoContent {
			t.Fatalf("status = %d, body %s", rec.Code, rec.Body)
		}
		want := account.Request{
			Successors:     []account.Successor{{GroupID: testGroupID, UserID: testSuccessorID}},
			DeleteGroupIDs: []uuid.UUID{testSoloID},
		}
		if len(accounts.deletes) != 1 || !reflect.DeepEqual(accounts.deletes[0], want) || accounts.deletedBy[0] != testUserID {
			t.Errorf("Delete called with %+v by %v, want %+v by %v", accounts.deletes, accounts.deletedBy, want, testUserID)
		}
		var cleared *http.Cookie
		for _, c := range rec.Result().Cookies() {
			if c.Name == testCookieName {
				cleared = c
			}
		}
		requireCacheCleared(t, rec)
		if cleared == nil || cleared.MaxAge >= 0 || cleared.Value != "" {
			t.Errorf("session cookie = %+v, want one that expires now", cleared)
		}
	})

	t.Run("a renewed session sends only the clearing cookie", func(t *testing.T) {
		rec := accountRequestRenewed(t, &fakeAccounts{}, time.Now().Add(24*time.Hour), http.MethodDelete, mePath, validBody, true, nil)

		if rec.Code != http.StatusNoContent {
			t.Fatalf("status = %d, body %s", rec.Code, rec.Body)
		}
		set := rec.Result().Header.Values("Set-Cookie")
		if len(set) != 1 {
			t.Fatalf("Set-Cookie headers = %q, want exactly one", set)
		}
		if c := rec.Result().Cookies()[0]; c.Name != testCookieName || c.MaxAge >= 0 || c.Value != "" {
			t.Errorf("cookie = %+v, want the session cookie expiring now", c)
		}
	})

	t.Run("empty and null arrays count as empty", func(t *testing.T) {
		for _, body := range []string{
			`{"successors":[],"deleteGroupIds":[]}`,
			`{"successors":null,"deleteGroupIds":null}`,
		} {
			accounts := &fakeAccounts{}
			rec := accountRequest(t, accounts, http.MethodDelete, mePath, body, true, nil)

			if rec.Code != http.StatusNoContent {
				t.Errorf("body %s: status = %d, want 204", body, rec.Code)
			}
			if len(accounts.deletes) != 1 || len(accounts.deletes[0].Successors) != 0 || len(accounts.deletes[0].DeleteGroupIDs) != 0 {
				t.Errorf("body %s: Delete called with %+v, want empty request", body, accounts.deletes)
			}
		}
	})

	tests := []struct {
		name       string
		body       string
		session    bool
		headers    map[string]string
		serviceErr error
		wantStatus int
		wantCode   string
		wantCalled bool
	}{
		{name: "contradicting request", body: validBody, session: true, serviceErr: fmt.Errorf("check: %w", account.ErrInvalidRequest),
			wantStatus: http.StatusBadRequest, wantCode: "INVALID_REQUEST", wantCalled: true},
		{name: "outdated request", body: validBody, session: true, serviceErr: fmt.Errorf("check: %w", account.ErrOutdated),
			wantStatus: http.StatusConflict, wantCode: "ACCOUNT_DELETION_OUTDATED", wantCalled: true},
		{name: "user is gone", body: validBody, session: true, serviceErr: fmt.Errorf("lock user: %w", account.ErrNotFound),
			wantStatus: http.StatusUnauthorized, wantCode: "UNAUTHENTICATED", wantCalled: true},
		{name: "service failure", body: validBody, session: true, serviceErr: errors.New("connection refused"),
			wantStatus: http.StatusInternalServerError, wantCode: "INTERNAL_ERROR", wantCalled: true},
		{name: "malformed JSON", body: `{`, session: true,
			wantStatus: http.StatusBadRequest, wantCode: "INVALID_REQUEST"},
		{name: "no body", body: ``, session: true,
			wantStatus: http.StatusBadRequest, wantCode: "INVALID_REQUEST"},
		{name: "no UUID in the list", body: `{"successors":[],"deleteGroupIds":["nope"]}`, session: true,
			wantStatus: http.StatusBadRequest, wantCode: "INVALID_REQUEST"},
		{name: "no session", body: validBody, session: false,
			wantStatus: http.StatusUnauthorized, wantCode: "UNAUTHENTICATED"},
		{name: "from another site", body: validBody, session: true, headers: map[string]string{"Sec-Fetch-Site": "cross-site"},
			wantStatus: http.StatusForbidden, wantCode: "CROSS_ORIGIN_REQUEST"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			accounts := &fakeAccounts{err: tt.serviceErr}

			rec := accountRequest(t, accounts, http.MethodDelete, mePath, tt.body, tt.session, tt.headers)

			if rec.Code != tt.wantStatus {
				t.Errorf("status = %d, want %d (body %s)", rec.Code, tt.wantStatus, rec.Body)
			}
			if got := strings.TrimSpace(rec.Body.String()); got != errorBody(tt.wantCode) {
				t.Errorf("body = %s, want %s", got, errorBody(tt.wantCode))
			}
			if called := len(accounts.deletes) > 0; called != tt.wantCalled {
				t.Errorf("service called = %v, want %v", called, tt.wantCalled)
			}
			// A failed deletion must not log the user out.
			for _, c := range rec.Result().Cookies() {
				if c.Name == testCookieName && c.MaxAge < 0 {
					t.Errorf("failed request cleared the session cookie")
				}
			}
		})
	}
}
