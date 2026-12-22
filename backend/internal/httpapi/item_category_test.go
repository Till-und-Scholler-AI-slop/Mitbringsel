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

	"tuolino/internal/config"
	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/item"
	"tuolino/internal/itemcategory"
	"tuolino/internal/suggestion"
	"tuolino/internal/user"
)

const testCategoryClock = "0000019a2b3c4d5f-0003-phone_1"

type fakeCategories struct {
	stored suggestion.Suggestion
	err    error

	calls      int
	gotActor   uuid.UUID
	gotGroupID uuid.UUID
	got        itemcategory.Assignment
}

func (f *fakeCategories) Set(_ context.Context, actor, groupID uuid.UUID, a itemcategory.Assignment) (suggestion.Suggestion, error) {
	f.calls++
	f.gotActor, f.gotGroupID, f.got = actor, groupID, a
	return f.stored, f.err
}

func categoryRequest(t *testing.T, svc ItemCategoryService, loggedIn bool, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	router := NewRouter(Deps{
		Env:        config.EnvDevelopment,
		DB:         fakePinger{},
		Sessions:   &fakeSessions{fakeValidator: fakeValidator{validToken: groupToken}},
		Users:      &fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}},
		Categories: svc,
	})
	req := httptest.NewRequest(http.MethodPut, path, strings.NewReader(body))
	if loggedIn {
		req.AddCookie(&http.Cookie{Name: testCookieName, Value: groupToken})
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

// categorySuggestion is a stored suggestion with a time outside UTC.
func categorySuggestion() suggestion.Suggestion {
	return suggestion.Suggestion{
		ID:            uuid.MustParse("0190a8c4-0000-7000-8000-0000000000e1"),
		Name:          "Eier",
		UseCount:      3,
		LastUsedAt:    time.Date(2026, 6, 15, 14, 0, 0, 0, testZone),
		Category:      ptr("chilled"),
		CategoryClock: ptr(testCategoryClock),
	}
}

func TestSetItemCategory_passesTheAssignmentOn(t *testing.T) {
	tests := []struct {
		name     string
		category string
		want     *itemcategory.Category
	}{
		{"a category", `"chilled"`, ptr(itemcategory.Chilled)},
		{"other", `"other"`, ptr(itemcategory.Other)},
		{"null goes back to automatic", `null`, nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := &fakeCategories{stored: categorySuggestion()}

			rec := categoryRequest(t, svc, true, groupPathFor("/item-categories"),
				fmt.Sprintf(`{"name":"Eier","category":%s,"clock":%q}`, tt.category, testCategoryClock))

			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, body %s", rec.Code, rec.Body)
			}
			want := itemcategory.Assignment{Name: "Eier", Category: tt.want, Clock: testCategoryClock}
			if svc.gotActor != testUserID || svc.gotGroupID != testGroupID || !reflect.DeepEqual(svc.got, want) {
				t.Errorf("service got %s, %s, %+v, want %+v", svc.gotActor, svc.gotGroupID, svc.got, want)
			}
		})
	}
}

func TestSetItemCategory_answersTheStoredSuggestion(t *testing.T) {
	rec := categoryRequest(t, &fakeCategories{stored: categorySuggestion()}, true, groupPathFor("/item-categories"),
		fmt.Sprintf(`{"name":"eier","category":"pantry","clock":%q}`, testCategoryClock))

	requireUTCTimestamps(t, rec.Body.Bytes())
	var got apigen.ItemSuggestion
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode %s: %v", rec.Body, err)
	}
	if got.Name != "Eier" || got.UseCount != 3 || got.Category == nil || *got.Category != apigen.ItemCategoryChilled ||
		got.CategoryClock == nil || *got.CategoryClock != testCategoryClock {
		t.Errorf("answer = %s", rec.Body)
	}
}

func TestSetItemCategory_refused(t *testing.T) {
	valid := fmt.Sprintf(`{"name":"Eier","category":"chilled","clock":%q}`, testCategoryClock)
	tests := []struct {
		name       string
		path       string
		body       string
		err        error
		wantStatus int
		wantCode   apigen.ErrorCode
		wantCalls  int
	}{
		// Left out must not count as null: that would remove the assignment.
		{name: "category missing", body: fmt.Sprintf(`{"name":"Eier","clock":%q}`, testCategoryClock), wantStatus: 400, wantCode: apigen.ErrorCodeInvalidRequest},
		{name: "category is a number", body: fmt.Sprintf(`{"name":"Eier","category":3,"clock":%q}`, testCategoryClock), wantStatus: 400, wantCode: apigen.ErrorCodeInvalidRequest},
		{name: "clock missing", body: `{"name":"Eier","category":"chilled"}`, wantStatus: 400, wantCode: apigen.ErrorCodeInvalidRequest},
		{name: "clock invalid", body: `{"name":"Eier","category":"chilled","clock":"now"}`, wantStatus: 400, wantCode: apigen.ErrorCodeInvalidRequest},
		{name: "no JSON", body: `Eier`, wantStatus: 400, wantCode: apigen.ErrorCodeInvalidRequest},
		{name: "group ID malformed", path: "/api/v1/groups/not-a-uuid/item-categories", body: valid, wantStatus: 400, wantCode: apigen.ErrorCodeInvalidRequest},
		{name: "invalid name", body: valid, err: item.ErrInvalidName, wantStatus: 400, wantCode: apigen.ErrorCodeItemNameInvalid, wantCalls: 1},
		{name: "invalid category", body: valid, err: itemcategory.ErrInvalidCategory, wantStatus: 400, wantCode: apigen.ErrorCodeItemCategoryInvalid, wantCalls: 1},
		{name: "not a member", body: valid, err: itemcategory.ErrGroupNotFound, wantStatus: 404, wantCode: apigen.ErrorCodeGroupNotFound, wantCalls: 1},
		{name: "database down", body: valid, err: errors.New("db down"), wantStatus: 500, wantCode: apigen.ErrorCodeInternal, wantCalls: 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := &fakeCategories{err: tt.err}
			path := tt.path
			if path == "" {
				path = groupPathFor("/item-categories")
			}

			rec := categoryRequest(t, svc, true, path, tt.body)

			if rec.Code != tt.wantStatus || errorCodeOf(t, rec) != tt.wantCode {
				t.Errorf("answer = %d %s, want %d %s", rec.Code, rec.Body, tt.wantStatus, tt.wantCode)
			}
			if svc.calls != tt.wantCalls {
				t.Errorf("service called %d times, want %d", svc.calls, tt.wantCalls)
			}
		})
	}

	t.Run("requires login", func(t *testing.T) {
		svc := &fakeCategories{}
		rec := categoryRequest(t, svc, false, groupPathFor("/item-categories"), valid)
		if rec.Code != http.StatusUnauthorized || svc.calls != 0 {
			t.Errorf("status = %d after %d calls, want 401 and none", rec.Code, svc.calls)
		}
	})
}

// Clients of before #139 and the word list depend on it: without an
// assignment the keys are left out, and "back to automatic" is a clock alone.
func TestNewItemSuggestionResponse_category(t *testing.T) {
	base := []string{"id", "name", "quantity", "unit", "useCount", "lastUsedAt"}
	tests := []struct {
		name            string
		category, clock *string
		want            []string
	}{
		{"never assigned", nil, nil, base},
		{"assigned", ptr("other"), ptr(testCategoryClock), append(base[:6:6], "category", "categoryClock")},
		{"back to automatic", nil, ptr(testCategoryClock), append(base[:6:6], "categoryClock")},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s := categorySuggestion()
			s.Category, s.CategoryClock = tt.category, tt.clock
			data, err := json.Marshal(newItemSuggestionResponse(s))
			if err != nil {
				t.Fatal(err)
			}
			var got map[string]json.RawMessage
			if err := json.Unmarshal(data, &got); err != nil {
				t.Fatal(err)
			}
			requireKeys(t, "suggestion", got, tt.want...)
		})
	}
}

func TestBroadcaster_ItemCategoryChanged(t *testing.T) {
	hub := &fakeHub{}
	b := &Broadcaster{hub: hub}

	b.ItemCategoryChanged(context.Background(), testGroupID, testMemberID, categorySuggestion())

	raw, top, payload := requireOneBroadcast(t, hub)
	requireKeys(t, "message", top, "type", "payload")
	requireKeys(t, "payload", payload, "actorId", "groupId", "suggestion")
	requireString(t, "type", top["type"], "itemCategoryChanged")
	requireString(t, "actorId", payload["actorId"], testMemberID.String())
	requireString(t, "groupId", payload["groupId"], testGroupID.String())
	requireUTCTimestamps(t, raw)
	var got apigen.ItemSuggestion
	if err := json.Unmarshal(payload["suggestion"], &got); err != nil {
		t.Fatal(err)
	}
	if got.Name != "Eier" || got.Category == nil || *got.Category != apigen.ItemCategoryChilled {
		t.Errorf("suggestion = %s", payload["suggestion"])
	}
}
