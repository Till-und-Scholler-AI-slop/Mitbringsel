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

	"tuolino/internal/activity"
	"tuolino/internal/config"
	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/user"
)

type fakeActivities struct {
	page activity.Page
	err  error

	gotActor   uuid.UUID
	gotGroupID uuid.UUID
	gotBefore  string
	gotLimit   int
	calls      int
}

func (f *fakeActivities) ListForGroup(_ context.Context, actor, groupID uuid.UUID, before string, limit int) (activity.Page, error) {
	f.calls++
	f.gotActor = actor
	f.gotGroupID = groupID
	f.gotBefore = before
	f.gotLimit = limit
	return f.page, f.err
}

func activityRequest(t *testing.T, svc ActivityService, loggedIn bool, path string) *httptest.ResponseRecorder {
	t.Helper()
	router := NewRouter(Deps{
		Env:        config.EnvDevelopment,
		DB:         fakePinger{},
		Sessions:   &fakeSessions{fakeValidator: fakeValidator{validToken: groupToken}},
		Users:      &fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}},
		Activities: svc,
	})
	req := httptest.NewRequest(http.MethodGet, path, nil)
	if loggedIn {
		req.AddCookie(&http.Cookie{Name: testCookieName, Value: groupToken})
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func groupActivityPathFor(query string) string {
	return groupPathFor("/activity" + query)
}

func errorCodeOf(t *testing.T, rec *httptest.ResponseRecorder) apigen.ErrorCode {
	t.Helper()
	var body apigen.Error
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode error body %q: %v", rec.Body.String(), err)
	}
	return body.Error.Code
}

func TestListGroupActivity(t *testing.T) {
	t.Run("requires login", func(t *testing.T) {
		svc := &fakeActivities{}
		rec := activityRequest(t, svc, false, groupActivityPathFor(""))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
		if svc.calls != 0 {
			t.Errorf("service called %d times, want 0", svc.calls)
		}
	})

	t.Run("returns entries in UTC with details and nextCursor", func(t *testing.T) {
		entryID1 := uuid.MustParse("0190a8c4-0000-7000-8000-0000000000c1")
		entryID2 := uuid.MustParse("0190a8c4-0000-7000-8000-0000000000c2")
		entryID3 := uuid.MustParse("0190a8c4-0000-7000-8000-0000000000c3")
		listID := uuid.MustParse("0190a8c4-0000-7000-8000-0000000000d1")
		actorID := testUserID
		itemName := "Hafermilch"
		listName := "Getränke"
		fromName := "Supermarkt"
		qty := 2.0
		unit := "l"
		count := 3
		// Use testZone (non-UTC) so a missing .UTC() call fails requireUTCTimestamps.
		ts := time.Date(2026, 6, 15, 14, 0, 0, 0, testZone)

		svc := &fakeActivities{
			page: activity.Page{
				Entries: []activity.Entry{
					{
						ID:             entryID1,
						GroupID:        testGroupID,
						ListID:         listID,
						ActorID:        &actorID,
						ActorName:      "Anna Müller",
						ActorAvatarURL: "https://example.com/anna.png",
						Kind:           activity.KindChanged,
						ItemName:       &itemName,
						Detail: &activity.Detail{
							Fields:   []activity.ChangedField{activity.ChangedQuantity},
							Quantity: &qty,
							Unit:     &unit,
						},
						CreatedAt: ts,
					},
					{
						ID:        entryID2,
						GroupID:   testGroupID,
						ListID:    listID,
						ActorID:   nil,
						Kind:      activity.KindCheckedRemoved,
						ItemName:  nil,
						Detail:    &activity.Detail{Count: &count},
						CreatedAt: ts.Add(-time.Minute),
					},
					{
						ID:        entryID3,
						GroupID:   testGroupID,
						ListID:    listID,
						ActorID:   &actorID,
						ActorName: "Anna Müller",
						Kind:      activity.KindListRenamed,
						ListName:  &listName,
						Detail:    &activity.Detail{FromName: &fromName},
						CreatedAt: ts.Add(-2 * time.Minute),
					},
					{
						ID:        uuid.New(),
						GroupID:   testGroupID,
						ListID:    listID,
						ActorID:   &actorID,
						ActorName: "Anna Müller",
						Kind:      activity.KindRecipeAdded,
						Detail: &activity.Detail{Count: &count, RecipeID: ptr(testRecipeID), RecipeName: ptr("Linsensuppe"),
							BatchClock: ptr("0000019a2b3c4d5e-0001-3f2a9c")},
						CreatedAt: ts.Add(-3 * time.Minute),
					},
				},
				NextCursor: "opaque-cursor",
			},
		}

		rec := activityRequest(t, svc, true, groupActivityPathFor("?before=prev-cursor&limit=20"))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		requireUTCTimestamps(t, rec.Body.Bytes())
		// The clock of a batch stays on the server (ADR 0017).
		if body := rec.Body.String(); strings.Contains(body, "batchClock") || strings.Contains(body, "3f2a9c") {
			t.Errorf("the response has the clock of the batch: %s", body)
		}

		if svc.gotActor != testUserID || svc.gotGroupID != testGroupID || svc.gotBefore != "prev-cursor" || svc.gotLimit != 20 {
			t.Errorf("service args = (%v, %v, %q, %d)", svc.gotActor, svc.gotGroupID, svc.gotBefore, svc.gotLimit)
		}

		var got apigen.ActivityList
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if len(got.Entries) != 4 {
			t.Fatalf("len(entries) = %d, want 4", len(got.Entries))
		}
		if got.NextCursor == nil || *got.NextCursor != "opaque-cursor" {
			t.Errorf("nextCursor = %v, want opaque-cursor", got.NextCursor)
		}
		e0 := got.Entries[0]
		if e0.ActorName == nil || *e0.ActorName != "Anna Müller" || e0.ActorAvatarURL == nil || *e0.ActorAvatarURL != "https://example.com/anna.png" {
			t.Errorf("entry[0] actor = (%v, %v)", e0.ActorName, e0.ActorAvatarURL)
		}
		if e0.ListName != nil {
			t.Errorf("entry[0] listName = %v, want nil", e0.ListName)
		}
		if e0.Detail == nil || e0.Detail.Quantity == nil || *e0.Detail.Quantity != 2 || e0.Detail.Unit == nil || *e0.Detail.Unit != apigen.UnitL {
			t.Errorf("entry[0] detail = %+v", e0.Detail)
		}
		e1 := got.Entries[1]
		if e1.ActorID != nil || e1.ActorName != nil || e1.ActorAvatarURL != nil || e1.ItemName != nil || e1.ListName != nil {
			t.Errorf("entry[1] expected nil actor, itemName and listName, got %+v", e1)
		}
		if e1.Detail == nil || e1.Detail.Count == nil || *e1.Detail.Count != 3 {
			t.Errorf("entry[1] detail = %+v, want count=3", e1.Detail)
		}
		e2 := got.Entries[2]
		if e2.Kind != apigen.ActivityKindListRenamed || e2.ItemName != nil || e2.ListName == nil || *e2.ListName != "Getränke" {
			t.Errorf("entry[2] = %+v, want listRenamed with listName=Getränke and nil itemName", e2)
		}
		if e2.Detail == nil || e2.Detail.FromName == nil || *e2.Detail.FromName != "Supermarkt" {
			t.Errorf("entry[2] detail = %+v, want fromName=Supermarkt", e2.Detail)
		}
		e3 := got.Entries[3]
		if e3.Kind != apigen.ActivityKindRecipeAdded || e3.ItemName != nil || e3.ListName != nil {
			t.Errorf("entry[3] = %+v, want recipeAdded with nil itemName and listName", e3)
		}
		if e3.Detail == nil || e3.Detail.Count == nil || *e3.Detail.Count != 3 ||
			e3.Detail.RecipeID == nil || *e3.Detail.RecipeID != testRecipeID ||
			e3.Detail.RecipeName == nil || *e3.Detail.RecipeName != "Linsensuppe" {
			t.Errorf("entry[3] detail = %+v, want count, recipeId and recipeName", e3.Detail)
		}
	})

	t.Run("empty list encodes as [] and nextCursor null", func(t *testing.T) {
		svc := &fakeActivities{}
		rec := activityRequest(t, svc, true, groupActivityPathFor(""))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		body := strings.TrimSpace(rec.Body.String())
		if !strings.Contains(body, `"entries":[]`) || !strings.Contains(body, `"nextCursor":null`) {
			t.Errorf("body = %s, want entries:[] and nextCursor:null", body)
		}
	})

	t.Run("rejects malformed path or query params", func(t *testing.T) {
		paths := []string{
			"/api/v1/groups/not-a-uuid/activity",
			groupActivityPathFor("?before="),
			groupActivityPathFor("?limit="),
			groupActivityPathFor("?limit=0"),
			groupActivityPathFor("?limit=-5"),
			groupActivityPathFor("?limit=101"),
			groupActivityPathFor("?limit=abc"),
		}
		for _, p := range paths {
			svc := &fakeActivities{}
			rec := activityRequest(t, svc, true, p)
			if rec.Code != http.StatusBadRequest {
				t.Errorf("GET %s status = %d, want 400", p, rec.Code)
			}
			if code := errorCodeOf(t, rec); code != apigen.ErrorCodeInvalidRequest {
				t.Errorf("GET %s code = %q, want INVALID_REQUEST", p, code)
			}
			if svc.calls != 0 {
				t.Errorf("GET %s called service %d times, want 0", p, svc.calls)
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
			{name: "group not found", err: activity.ErrGroupNotFound, wantStatus: http.StatusNotFound, wantCode: apigen.ErrorCodeGroupNotFound},
			{name: "invalid cursor", err: activity.ErrInvalidCursor, wantStatus: http.StatusBadRequest, wantCode: apigen.ErrorCodeInvalidRequest},
			{name: "invalid limit", err: activity.ErrInvalidLimit, wantStatus: http.StatusBadRequest, wantCode: apigen.ErrorCodeInvalidRequest},
			{name: "internal error", err: errors.New("db down"), wantStatus: http.StatusInternalServerError, wantCode: apigen.ErrorCodeInternal},
		}
		for _, tc := range tests {
			t.Run(tc.name, func(t *testing.T) {
				rec := activityRequest(t, &fakeActivities{err: tc.err}, true, groupActivityPathFor(""))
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
