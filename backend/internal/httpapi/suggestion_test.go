package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/config"
	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/suggestion"
	"tuolino/internal/user"
)

type fakeSuggestions struct {
	items     []suggestion.Suggestion
	listErr   error
	deleteErr error

	gotActor        uuid.UUID
	gotGroupID      uuid.UUID
	gotSuggestionID uuid.UUID
	listCalls       int
	deleteCalls     int
}

func (f *fakeSuggestions) ListForGroup(_ context.Context, actor, groupID uuid.UUID) ([]suggestion.Suggestion, error) {
	f.listCalls++
	f.gotActor = actor
	f.gotGroupID = groupID
	return f.items, f.listErr
}

func (f *fakeSuggestions) Delete(_ context.Context, actor, groupID, suggestionID uuid.UUID) error {
	f.deleteCalls++
	f.gotActor = actor
	f.gotGroupID = groupID
	f.gotSuggestionID = suggestionID
	return f.deleteErr
}

func suggestionRequest(t *testing.T, svc SuggestionService, loggedIn bool, method, path string) *httptest.ResponseRecorder {
	t.Helper()
	router := NewRouter(Deps{
		Env:         config.EnvDevelopment,
		DB:          fakePinger{},
		Sessions:    &fakeSessions{fakeValidator: fakeValidator{validToken: groupToken}},
		Users:       &fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}},
		Suggestions: svc,
	})
	req := httptest.NewRequest(method, path, nil)
	if loggedIn {
		req.AddCookie(&http.Cookie{Name: testCookieName, Value: groupToken})
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func TestListGroupSuggestions(t *testing.T) {
	t.Run("requires login", func(t *testing.T) {
		svc := &fakeSuggestions{}
		rec := suggestionRequest(t, svc, false, http.MethodGet, groupPathFor("/suggestions"))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
		if svc.listCalls != 0 {
			t.Errorf("service called %d times, want 0", svc.listCalls)
		}
	})

	t.Run("returns suggestions with UTC timestamps", func(t *testing.T) {
		id1 := uuid.MustParse("0190a8c4-0000-7000-8000-0000000000e1")
		id2 := uuid.MustParse("0190a8c4-0000-7000-8000-0000000000e2")
		qty := 2.0
		unit := "l"
		// Use testZone (non-UTC) so a missing .UTC() call fails requireUTCTimestamps.
		ts := time.Date(2026, 6, 15, 14, 0, 0, 0, testZone)

		svc := &fakeSuggestions{
			items: []suggestion.Suggestion{
				{ID: id1, Name: "Hafermilch", Quantity: &qty, Unit: &unit, UseCount: 5, LastUsedAt: ts},
				{ID: id2, Name: "Brot", Quantity: nil, Unit: nil, UseCount: 1, LastUsedAt: ts.Add(-time.Hour)},
			},
		}

		rec := suggestionRequest(t, svc, true, http.MethodGet, groupPathFor("/suggestions"))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		requireUTCTimestamps(t, rec.Body.Bytes())

		if svc.gotActor != testUserID || svc.gotGroupID != testGroupID {
			t.Errorf("service args = (%v, %v)", svc.gotActor, svc.gotGroupID)
		}

		var got apigen.ItemSuggestionList
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if len(got.Suggestions) != 2 {
			t.Fatalf("len(suggestions) = %d, want 2", len(got.Suggestions))
		}
		s0 := got.Suggestions[0]
		if s0.ID != id1 || s0.Name != "Hafermilch" || s0.Quantity == nil || *s0.Quantity != 2 || s0.Unit == nil || *s0.Unit != apigen.UnitL || s0.UseCount != 5 {
			t.Errorf("suggestions[0] = %+v", s0)
		}
		s1 := got.Suggestions[1]
		if s1.ID != id2 || s1.Name != "Brot" || s1.Quantity != nil || s1.Unit != nil || s1.UseCount != 1 {
			t.Errorf("suggestions[1] = %+v", s1)
		}
	})

	t.Run("empty list encodes as []", func(t *testing.T) {
		svc := &fakeSuggestions{}
		rec := suggestionRequest(t, svc, true, http.MethodGet, groupPathFor("/suggestions"))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if body := strings.TrimSpace(rec.Body.String()); !strings.Contains(body, `"suggestions":[]`) {
			t.Errorf("body = %s, want suggestions:[]", body)
		}
	})

	t.Run("rejects malformed groupId", func(t *testing.T) {
		svc := &fakeSuggestions{}
		rec := suggestionRequest(t, svc, true, http.MethodGet, "/api/v1/groups/not-a-uuid/suggestions")
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want 400", rec.Code)
		}
		if code := errorCodeOf(t, rec); code != apigen.ErrorCodeInvalidRequest {
			t.Errorf("code = %q, want INVALID_REQUEST", code)
		}
		if svc.listCalls != 0 {
			t.Errorf("service called %d times, want 0", svc.listCalls)
		}
	})

	t.Run("maps domain errors", func(t *testing.T) {
		tests := []struct {
			name       string
			err        error
			wantStatus int
			wantCode   apigen.ErrorCode
		}{
			{name: "group not found", err: suggestion.ErrGroupNotFound, wantStatus: http.StatusNotFound, wantCode: apigen.ErrorCodeGroupNotFound},
			{name: "internal error", err: errors.New("db down"), wantStatus: http.StatusInternalServerError, wantCode: apigen.ErrorCodeInternal},
		}
		for _, tc := range tests {
			t.Run(tc.name, func(t *testing.T) {
				rec := suggestionRequest(t, &fakeSuggestions{listErr: tc.err}, true, http.MethodGet, groupPathFor("/suggestions"))
				if rec.Code != tc.wantStatus {
					t.Errorf("status = %d, want %d", rec.Code, tc.wantStatus)
				}
				if code := errorCodeOf(t, rec); code != tc.wantCode {
					t.Errorf("code = %q, want %q", code, tc.wantCode)
				}
			})
		}
	})
}

func TestDeleteGroupSuggestion(t *testing.T) {
	suggID := uuid.MustParse("0190a8c4-0000-7000-8000-0000000000f1")
	suggPath := groupPathFor("/suggestions/" + suggID.String())

	t.Run("requires login", func(t *testing.T) {
		svc := &fakeSuggestions{}
		rec := suggestionRequest(t, svc, false, http.MethodDelete, suggPath)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
		if svc.deleteCalls != 0 {
			t.Errorf("service called %d times, want 0", svc.deleteCalls)
		}
	})

	t.Run("deletes suggestion with 204", func(t *testing.T) {
		svc := &fakeSuggestions{}
		rec := suggestionRequest(t, svc, true, http.MethodDelete, suggPath)
		if rec.Code != http.StatusNoContent {
			t.Fatalf("status = %d, want 204; body=%s", rec.Code, rec.Body.String())
		}
		if svc.deleteCalls != 1 || svc.gotActor != testUserID || svc.gotGroupID != testGroupID || svc.gotSuggestionID != suggID {
			t.Errorf("service args = (calls=%d, actor=%v, group=%v, sugg=%v)", svc.deleteCalls, svc.gotActor, svc.gotGroupID, svc.gotSuggestionID)
		}
	})

	t.Run("rejects malformed path params", func(t *testing.T) {
		paths := []string{
			"/api/v1/groups/not-a-uuid/suggestions/" + suggID.String(),
			groupPathFor("/suggestions/not-a-uuid"),
		}
		for _, p := range paths {
			svc := &fakeSuggestions{}
			rec := suggestionRequest(t, svc, true, http.MethodDelete, p)
			if rec.Code != http.StatusBadRequest {
				t.Errorf("DELETE %s status = %d, want 400", p, rec.Code)
			}
			if code := errorCodeOf(t, rec); code != apigen.ErrorCodeInvalidRequest {
				t.Errorf("DELETE %s code = %q, want INVALID_REQUEST", p, code)
			}
			if svc.deleteCalls != 0 {
				t.Errorf("DELETE %s called service %d times, want 0", p, svc.deleteCalls)
			}
		}
	})

	t.Run("maps domain errors", func(t *testing.T) {
		tests := []struct {
			name       string
			err        error
			wantStatus int
			wantCode   apigen.ErrorCode
		}{
			{name: "group not found", err: suggestion.ErrGroupNotFound, wantStatus: http.StatusNotFound, wantCode: apigen.ErrorCodeGroupNotFound},
			{name: "internal error", err: errors.New("db down"), wantStatus: http.StatusInternalServerError, wantCode: apigen.ErrorCodeInternal},
		}
		for _, tc := range tests {
			t.Run(tc.name, func(t *testing.T) {
				rec := suggestionRequest(t, &fakeSuggestions{deleteErr: tc.err}, true, http.MethodDelete, suggPath)
				if rec.Code != tc.wantStatus {
					t.Errorf("status = %d, want %d", rec.Code, tc.wantStatus)
				}
				if code := errorCodeOf(t, rec); code != tc.wantCode {
					t.Errorf("code = %q, want %q", code, tc.wantCode)
				}
			})
		}
	})
}
