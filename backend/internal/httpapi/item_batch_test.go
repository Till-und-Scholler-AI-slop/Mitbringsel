package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/config"
	"tuolino/internal/group"
	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/item"
	"tuolino/internal/list"
	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/user"
)

const testBatchClock = "0000019a2b3c4d5f-0003-phone_1"

var (
	testNewItemID  = uuid.MustParse("0190a8c4-0000-7000-8000-0000000000c2")
	testFallbackID = uuid.MustParse("0190a8c4-0000-7000-8000-0000000000c3")
)

func itemsBatchPathFor() string { return listPathFor("/items/batch") }

// batchBody is a valid request around the given entries, each a list of JSON
// objects separated by commas.
func batchBody(creates, updates string) string {
	return fmt.Sprintf(`{"recipeId":%q,"clock":%q,"creates":[%s],"updates":[%s]}`, testRecipeID, testBatchClock, creates, updates)
}

// batchUpdateBody is an update of testItemID; extra is added to the object,
// starting with a comma.
func batchUpdateBody(extra string) string {
	return fmt.Sprintf(`{"itemId":%q,"quantity":700,"fallback":{"id":%q,"name":"Mehl"}%s}`, testItemID, testFallbackID, extra)
}

func TestAddItemsBatch_passesTheBatchOn(t *testing.T) {
	items := &fakeItems{}
	create := fmt.Sprintf(`{"id":%q,"name":"Eier","quantity":3,"unit":"piece","note":"groß","sortKey":"a1"}`, testNewItemID)
	update := fmt.Sprintf(`{"itemId":%q,"quantity":700,"unit":"g","note":{"from":"Bio","to":"Bio, 200 g für Lasagne"},
		"fallback":{"id":%q,"name":"Mehl","quantity":200,"unit":"g"}}`, testItemID, testFallbackID)

	rec := itemRequest(t, items, http.MethodPost, itemsBatchPathFor(), batchBody(create, update))

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body %s", rec.Code, rec.Body)
	}
	if want := fmt.Sprintf("AddBatch %s %s %s", testUserID, testListID, testBatchClock); len(items.calls) != 1 || items.calls[0] != want {
		t.Errorf("calls = %q, want [%q]", items.calls, want)
	}
	want := item.Batch{
		RecipeID: testRecipeID,
		Creates: []item.NewItem{{
			ID: testNewItemID, Name: "Eier", Quantity: ptr(3.0), Unit: ptr(item.UnitPiece), Note: ptr("groß"), SortKey: item.Some("a1"),
		}},
		Updates: []item.BatchUpdate{{
			ItemID: testItemID, Quantity: 700, Unit: ptr(item.UnitGram),
			Note:     &item.NoteChange{From: ptr("Bio"), To: ptr("Bio, 200 g für Lasagne")},
			Fallback: item.NewItem{ID: testFallbackID, Name: "Mehl", Quantity: ptr(200.0), Unit: ptr(item.UnitGram)},
		}},
	}
	if !reflect.DeepEqual(items.batch, want) {
		t.Errorf("batch = %+v, want %+v", items.batch, want)
	}
}

// Everything optional is left out: nothing of it may turn into a value.
func TestAddItemsBatch_optionalFields(t *testing.T) {
	tests := []struct {
		name     string
		extra    string
		wantNote *item.NoteChange
	}{
		{"without a note", "", nil},
		{"note null", `,"note":null`, nil},
		{"unit null", `,"unit":null`, nil},
		{"the item had no note", `,"note":{"from":null,"to":"200 g für Lasagne"}`, &item.NoteChange{To: ptr("200 g für Lasagne")}},
		{"an empty text removes the note", `,"note":{"from":"Bio","to":""}`, &item.NoteChange{From: ptr("Bio"), To: ptr("")}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			items := &fakeItems{}

			rec := itemRequest(t, items, http.MethodPost, itemsBatchPathFor(), batchBody("", batchUpdateBody(tt.extra)))

			if rec.Code != http.StatusOK || len(items.batch.Updates) != 1 {
				t.Fatalf("status = %d, body %s, batch %+v", rec.Code, rec.Body, items.batch)
			}
			want := item.BatchUpdate{
				ItemID: testItemID, Quantity: 700, Note: tt.wantNote,
				Fallback: item.NewItem{ID: testFallbackID, Name: "Mehl"},
			}
			if got := items.batch.Updates[0]; !reflect.DeepEqual(got, want) {
				t.Errorf("update = %+v, want %+v", got, want)
			}
		})
	}
}

func TestAddItemsBatch_answer(t *testing.T) {
	t.Run("items and tombstones", func(t *testing.T) {
		tombstone := testItem()
		tombstone.ID = testFallbackID
		tombstone.DeletedAt = ptr(itemTime)
		tombstone.ServerSeq = 43
		items := &fakeItems{batchResult: item.BatchResult{Items: []item.Item{testItem()}, Deleted: []item.Item{tombstone}}}

		rec := itemRequest(t, items, http.MethodPost, itemsBatchPathFor(), batchBody("", ""))

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, body %s", rec.Code, rec.Body)
		}
		requireUTCTimestamps(t, rec.Body.Bytes())
		var got apigen.AddItemsBatchResult
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("decode %s: %v", rec.Body, err)
		}
		if len(got.Items) != 1 || got.Items[0].ID != testItemID || got.Items[0].RecipeID == nil || *got.Items[0].RecipeID != testRecipeID {
			t.Errorf("items = %+v, want the test item with its recipe", got.Items)
		}
		if want := []apigen.DeletedItem{{ItemID: testFallbackID, ServerSeq: 43}}; !reflect.DeepEqual(got.Deleted, want) {
			t.Errorf("deleted = %+v, want %+v", got.Deleted, want)
		}
	})

	t.Run("none is an empty array, not null", func(t *testing.T) {
		rec := itemRequest(t, &fakeItems{}, http.MethodPost, itemsBatchPathFor(), batchBody("", ""))

		if got := strings.TrimSpace(rec.Body.String()); rec.Code != http.StatusOK || got != `{"deleted":[],"items":[]}` {
			t.Errorf("status = %d, body = %s", rec.Code, got)
		}
	})
}

// TestAddItemsBatch_badRequests has what the handler refuses itself. The
// rules of the service are in TestAddItemsBatch_serviceRules.
func TestAddItemsBatch_badRequests(t *testing.T) {
	valid := batchBody("", batchUpdateBody(""))
	without := func(field string) string {
		return strings.Replace(valid, `"`+field+`":`, `"x":`, 1)
	}
	clock := func(value string) string {
		return strings.Replace(valid, `"`+testBatchClock+`"`, value, 1)
	}
	tests := []struct{ name, body string }{
		{"no body", ""},
		{"no JSON", "recipe=x"},
		{"without recipeId", without("recipeId")},
		{"recipeId is no UUID", strings.Replace(valid, testRecipeID.String(), "nope", 1)},
		{"recipeId is the zero UUID", strings.Replace(valid, testRecipeID.String(), uuid.Nil.String(), 1)},
		{"without creates", without("creates")},
		{"creates null", strings.Replace(valid, `"creates":[]`, `"creates":null`, 1)},
		{"without updates", without("updates")},
		{"without clock", without("clock")},
		{"clock null", clock(`null`)},
		{"clock empty", clock(`""`)},
		{"clock is no HLC", clock(`"yesterday"`)},
		{"clock in capitals", clock(`"0000019A2B3C4D5F-0003-phone"`)},
		{"item ID is no UUID", batchBody(`{"id":"nope","name":"Eier"}`, "")},
		{"quantity is no number", batchBody("", strings.Replace(batchUpdateBody(""), "700", `"viel"`, 1))},
		{"note is a text", batchBody("", batchUpdateBody(`,"note":"neu"`))},
		// Neither may count as "no note": without "to" the note would go.
		{"note without from", batchBody("", batchUpdateBody(`,"note":{"to":"neu"}`))},
		{"note without to", batchBody("", batchUpdateBody(`,"note":{"from":"alt"}`))},
		{"note with to null", batchBody("", batchUpdateBody(`,"note":{"from":"alt","to":null}`))},
		{"too large", `{"x":"` + strings.Repeat("a", maxItemsBatchBodyBytes) + `",` + valid[1:]},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			items := &fakeItems{}

			rec := itemRequest(t, items, http.MethodPost, itemsBatchPathFor(), tt.body)

			requireErrorCode(t, rec, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			if len(items.calls) != 0 {
				t.Errorf("service was called: %q", items.calls)
			}
		})
	}
	// Otherwise the cases above could fail for another reason.
	if rec := itemRequest(t, &fakeItems{}, http.MethodPost, itemsBatchPathFor(), valid); rec.Code != http.StatusOK {
		t.Errorf("the request they are made from: status = %d, body %s", rec.Code, rec.Body)
	}
}

// memberOfAnyList lets the real service find every list. The embedded
// interface is nil and only there for the methods a batch does not call.
type memberOfAnyList struct{ item.ListAccess }

func (memberOfAnyList) Get(_ context.Context, _, listID uuid.UUID) (list.List, error) {
	return list.List{ID: listID, GroupID: testGroupID}, nil
}

// TestAddItemsBatch_serviceRules sends invalid entries through the handler
// to the real service. It refuses them before it needs its repository, so
// that one is nil here.
func TestAddItemsBatch_serviceRules(t *testing.T) {
	entry := func(id uuid.UUID, extra string) string {
		return fmt.Sprintf(`{"id":%q,"name":"Eier"%s}`, id, extra)
	}
	many := make([]string, item.MaxBatchItems+1)
	for i := range many {
		many[i] = entry(uuid.New(), "")
	}
	noteOf := func(from, to string) string {
		return batchBody("", batchUpdateBody(fmt.Sprintf(`,"note":{"from":%q,"to":%q}`, from, to)))
	}
	tooLong := strings.Repeat("a", item.MaxNoteLength+1)

	tests := []struct {
		name string
		body string
		want apigen.ErrorCode
	}{
		{"no entry", batchBody("", ""), apigen.ErrorCodeInvalidRequest},
		{"101 entries", batchBody(strings.Join(many, ","), ""), apigen.ErrorCodeInvalidRequest},
		{"an ID twice", batchBody(entry(testFallbackID, ""), batchUpdateBody("")), apigen.ErrorCodeInvalidRequest},
		{"a new item without an ID", batchBody(`{"name":"Eier"}`, ""), apigen.ErrorCodeInvalidRequest},
		{"an update without a fallback", batchBody("", fmt.Sprintf(`{"itemId":%q,"quantity":700}`, testItemID)), apigen.ErrorCodeInvalidRequest},
		{"a new item without a name", batchBody(fmt.Sprintf(`{"id":%q}`, testNewItemID), ""), apigen.ErrorCodeItemNameInvalid},
		{"a quantity of 0", batchBody(entry(testNewItemID, `,"quantity":0`), ""), apigen.ErrorCodeItemQuantityInvalid},
		{"an update without a quantity", batchBody("", strings.Replace(batchUpdateBody(""), `"quantity"`, `"x"`, 1)), apigen.ErrorCodeItemQuantityInvalid},
		{"an unknown unit", batchBody("", batchUpdateBody(`,"unit":"cup"`)), apigen.ErrorCodeItemUnitInvalid},
		{"a sort key that is none", batchBody(entry(testNewItemID, `,"sortKey":""`), ""), apigen.ErrorCodeItemSortKeyInvalid},
		{"a note that is too long", batchBody(entry(testNewItemID, `,"note":"`+tooLong+`"`), ""), apigen.ErrorCodeItemNoteInvalid},
		{"a new note that is too long", noteOf("Bio", tooLong), apigen.ErrorCodeItemNoteInvalid},
		{"a seen note that is too long", noteOf(tooLong, "Bio"), apigen.ErrorCodeItemNoteInvalid},
		{"NUL in a name", batchBody(strings.Replace(entry(testNewItemID, ""), "Eier", `E\u0000ier`, 1), ""), apigen.ErrorCodeItemNameInvalid},
		{"NUL in a note", batchBody(entry(testNewItemID, `,"note":"\u0000"`), ""), apigen.ErrorCodeItemNoteInvalid},
		{"NUL in a new note", batchBody("", batchUpdateBody(`,"note":{"from":"Bio","to":"B\u0000io"}`)), apigen.ErrorCodeItemNoteInvalid},
		{"NUL in a seen note", batchBody("", batchUpdateBody(`,"note":{"from":"B\u0000io","to":"Bio"}`)), apigen.ErrorCodeItemNoteInvalid},
		{"NUL in the name of a fallback", batchBody("", strings.Replace(batchUpdateBody(""), "Mehl", `M\u0000ehl`, 1)), apigen.ErrorCodeItemNameInvalid},
		{"NUL in the note of a fallback", batchBody("", strings.Replace(batchUpdateBody(""), `"Mehl"`, `"Mehl","note":"\u0000"`, 1)), apigen.ErrorCodeItemNoteInvalid},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := item.NewService(nil, memberOfAnyList{}, nil)

			rec := itemRequest(t, svc, http.MethodPost, itemsBatchPathFor(), tt.body)

			requireErrorCode(t, rec, http.StatusBadRequest, tt.want)
		})
	}
}

// The largest batch, all of it updates with a note: every text is as long as
// the rules allow, in characters of two bytes like "ü".
func TestAddItemsBatch_largestBatchFits(t *testing.T) {
	text := func(n int) *string { return ptr(strings.Repeat("ü", n)) }
	unit := apigen.Unit(item.UnitPiece)
	req := apigen.AddItemsBatchRequest{RecipeID: testRecipeID, Clock: testBatchClock, Creates: []apigen.BatchNewItem{}}
	for range item.MaxBatchItems {
		req.Updates = append(req.Updates, apigen.BatchItemUpdate{
			ItemID: uuid.New(), Quantity: 99_999.123, Unit: &unit,
			Note: &apigen.BatchNoteChange{From: text(item.MaxNoteLength), To: *text(item.MaxNoteLength)},
			Fallback: apigen.BatchNewItem{
				ID: uuid.New(), Name: *text(item.MaxNameLength), Quantity: ptr(99_999.123), Unit: &unit,
				Note: text(item.MaxNoteLength), SortKey: ptr("a0" + strings.Repeat("V", 126)),
			},
		})
	}
	body, err := json.Marshal(req)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	items := &fakeItems{}

	rec := itemRequest(t, items, http.MethodPost, itemsBatchPathFor(), string(body))

	if rec.Code != http.StatusOK || len(items.batch.Updates) != item.MaxBatchItems {
		t.Errorf("status = %d, body = %s, %d updates, want 200 and %d; the request has %d bytes",
			rec.Code, rec.Body, len(items.batch.Updates), item.MaxBatchItems, len(body))
	}
}

func TestAddItemsBatch_rateLimitedPerUser(t *testing.T) {
	items := &fakeItems{}
	router := NewRouter(Deps{
		Env:       config.EnvDevelopment,
		DB:        fakePinger{},
		Sessions:  &fakeSessions{fakeValidator: fakeValidator{validToken: groupToken}},
		Users:     &fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}},
		Items:     items,
		ItemClock: fakeItemClock{},
		Recipes:   &fakeRecipes{recipe: testRecipe(), created: true},
	})
	sendFrom := func(ip, method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.RemoteAddr = ip + ":1234"
		req.AddCookie(&http.Cookie{Name: testCookieName, Value: groupToken})
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}

	for i := range itemsBatchRateLimit {
		if rec := sendFrom("192.0.2.1", http.MethodPost, itemsBatchPathFor(), batchBody("", "")); rec.Code != http.StatusOK {
			t.Fatalf("batch %d: status = %d, body %s", i+1, rec.Code, rec.Body)
		}
	}
	// The same user from another address is still the same user.
	requireRateLimited(t, sendFrom("192.0.2.2", http.MethodPost, itemsBatchPathFor(), batchBody("", "")))
	if len(items.calls) != itemsBatchRateLimit {
		t.Errorf("service calls = %d, want %d", len(items.calls), itemsBatchRateLimit)
	}
	// Other item routes do not share the budget.
	if rec := sendFrom("192.0.2.1", http.MethodPost, removeCheckedPathFor(), `{"itemIds":[]}`); rec.Code != http.StatusOK {
		t.Errorf("remove checked after the limit: status = %d, want 200", rec.Code)
	}
	// Neither do the writes of recipes, which have a limit of their own.
	if rec := sendFrom("192.0.2.1", http.MethodPost, recipesPath, createRecipeBody(minimalRecipeContentJSON)); rec.Code != http.StatusCreated {
		t.Errorf("create recipe after the limit: status = %d, want 201", rec.Code)
	}
}

// TestAddItemsBatch_overHTTP sends a whole batch and its repetition through
// the real router, services and database, while another member of the
// household listens. It covers what the tests of the single layers cannot:
// that they fit together.
func TestAddItemsBatch_overHTTP(t *testing.T) {
	const outsiderToken = "WS-OUTSIDER-TOKEN"
	pool := dbtest.NewPool(t)
	ctx := t.Context()
	newID := func(sql string, args ...any) uuid.UUID {
		t.Helper()
		var id uuid.UUID
		if err := pool.QueryRow(ctx, sql, args...).Scan(&id); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
		return id
	}
	newUser := func(name string) uuid.UUID {
		t.Helper()
		return newID(`INSERT INTO users (google_sub, email, display_name) VALUES ($1, $1 || '@example.com', $1) RETURNING id`, name)
	}
	anna, ben, outsider := newUser("anna"), newUser("ben"), newUser("carla")

	groupRepo := group.NewPostgresRepository(pool)
	household, err := group.NewService(groupRepo, nil).Create(ctx, anna, "WG")
	if err != nil {
		t.Fatalf("create group: %v", err)
	}
	if err := groupRepo.AddMember(ctx, household.ID, ben, group.RoleMember); err != nil {
		t.Fatalf("add member: %v", err)
	}
	lists := list.NewService(list.NewPostgresRepository(pool), groupRepo, nil)
	shopping, err := lists.Create(ctx, anna, household.ID, "Supermarkt", "")
	if err != nil {
		t.Fatalf("create list: %v", err)
	}
	recipeID := newID(`INSERT INTO recipes (author_id, visibility, title, servings, locale)
		VALUES ($1, 'households', 'Lasagne', 4, 'de') RETURNING id`, anna)

	// On the list: flour, and butter that Ben has deleted.
	clock, err := item.NewClock("phone", time.Now)
	if err != nil {
		t.Fatalf("new clock: %v", err)
	}
	setup := item.NewService(item.NewPostgresRepository(pool), lists, nil)
	existing := func(name string) uuid.UUID {
		t.Helper()
		it, err := setup.Create(ctx, anna, shopping.ID, item.NewItem{
			ID: uuid.New(), Name: name, Quantity: ptr(500.0), Unit: ptr(item.UnitGram), Note: ptr("Bio"),
		}, clock.Next())
		if err != nil {
			t.Fatalf("create %s: %v", name, err)
		}
		return it.ID
	}
	flour, butter := existing("Mehl"), existing("Butter")
	if _, err := setup.Delete(ctx, ben, butter); err != nil {
		t.Fatalf("delete butter: %v", err)
	}

	srv := newWSTestServer(t, wsTestOptions{
		sessions: &fakeWSSessions{users: map[string]uuid.UUID{wsTestToken: anna, wsOtherToken: ben, outsiderToken: outsider}},
		items: func(pub item.Publisher) ItemService {
			return item.NewService(item.NewPostgresRepository(pool), lists, pub)
		},
		groupService: func(pub group.Publisher) GroupService { return group.NewService(groupRepo, pub) },
	})
	bensPhone := connectWS(t, srv, wsOtherToken)
	requireMessage(t, bensPhone, "ready")

	eggs, flourFallback, butterFallback := uuid.New(), uuid.New(), uuid.New()
	unit := apigen.Unit(item.UnitGram)
	sent := clock.Next()
	body, err := json.Marshal(apigen.AddItemsBatchRequest{
		RecipeID: recipeID,
		Clock:    string(sent),
		Creates:  []apigen.BatchNewItem{{ID: eggs, Name: "Eier", Quantity: ptr(3.0)}},
		Updates: []apigen.BatchItemUpdate{
			{
				ItemID: flour, Quantity: 700, Unit: &unit,
				Note:     &apigen.BatchNoteChange{From: ptr("Bio"), To: "Bio, 200 g für Lasagne"},
				Fallback: apigen.BatchNewItem{ID: flourFallback, Name: "Mehl", Quantity: ptr(200.0), Unit: &unit},
			},
			{
				ItemID: butter, Quantity: 550, Unit: &unit,
				Fallback: apigen.BatchNewItem{ID: butterFallback, Name: "Butter", Quantity: ptr(50.0), Unit: &unit},
			},
		},
	})
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	itemsPath := "/api/v1/lists/" + shopping.ID.String() + "/items"
	send := func(token, method, path, body string, wantStatus int) string {
		t.Helper()
		resp := sendREST(t, srv, token, method, path, body)
		answer, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatalf("read answer: %v", err)
		}
		if resp.StatusCode != wantStatus {
			t.Fatalf("%s %s: status = %d, want %d, body %s", method, path, resp.StatusCode, wantStatus, answer)
		}
		return strings.TrimSpace(string(answer))
	}

	first := send(wsTestToken, http.MethodPost, itemsPath+"/batch", string(body), http.StatusOK)

	var result apigen.AddItemsBatchResult
	if err := json.Unmarshal([]byte(first), &result); err != nil {
		t.Fatalf("decode %s: %v", first, err)
	}
	// The items of a list as "name quantity note recipe".
	describe := func(items []apigen.Item) map[uuid.UUID]string {
		out := make(map[uuid.UUID]string, len(items))
		for _, it := range items {
			out[it.ID] = fmt.Sprintf("%s %s %s %t", it.Name, describePtr(it.Quantity), describePtr(it.Note), it.RecipeID != nil && *it.RecipeID == recipeID)
		}
		return out
	}
	want := map[uuid.UUID]string{
		eggs:           "Eier 3 null true",
		flour:          "Mehl 700 Bio, 200 g für Lasagne false",
		butterFallback: "Butter 50 null true",
	}
	if got := describe(result.Items); !reflect.DeepEqual(got, want) {
		t.Errorf("items = %v, want %v", got, want)
	}
	if len(result.Deleted) != 1 || result.Deleted[0].ItemID != butter {
		t.Errorf("deleted = %+v, want the butter", result.Deleted)
	}

	// Ben gets one message for all items, then the entry of the activity.
	changed := requireMessage(t, bensPhone, "itemsChanged")
	var event apigen.ItemsChangedPayload
	if err := json.Unmarshal(changed.Payload, &event); err != nil {
		t.Fatalf("decode %s: %v", changed.Payload, err)
	}
	if got := describe(event.Items); event.ActorID != anna || event.GroupID != household.ID || !reflect.DeepEqual(got, want) {
		t.Errorf("itemsChanged = %s, want %v from %s", changed.Payload, want, anna)
	}
	entry := requireMessage(t, bensPhone, "activityCreated")
	if got := string(entry.Payload); !strings.Contains(got, `"recipeAdded"`) || !strings.Contains(got, `"count":3`) || !strings.Contains(got, `"Lasagne"`) {
		t.Errorf("activityCreated = %s, want recipeAdded with 3 items of Lasagne", got)
	}

	// The answer got lost, the outbox sends the same request again.
	if again := send(wsTestToken, http.MethodPost, itemsPath+"/batch", string(body), http.StatusOK); again != first {
		t.Errorf("the repeated request answers\n%s, want the first answer\n%s", again, first)
	}
	// The next message is the pong, so the repetition sent nothing.
	requirePong(t, bensPhone)

	var stored apigen.ItemList
	if err := json.Unmarshal([]byte(send(wsOtherToken, http.MethodGet, itemsPath, "", http.StatusOK)), &stored); err != nil {
		t.Fatalf("decode items: %v", err)
	}
	if got := describe(stored.Items); !reflect.DeepEqual(got, want) {
		t.Errorf("stored items = %v, want %v", got, want)
	}

	// For someone outside the household the list does not exist.
	if got := send(outsiderToken, http.MethodPost, itemsPath+"/batch", string(body), http.StatusNotFound); got != errorBody("LIST_NOT_FOUND") {
		t.Errorf("outsider gets %s, want LIST_NOT_FOUND", got)
	}
}
