package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/activity"
	"tuolino/internal/item"
)

// fakeHub records what the Broadcaster hands over.
type fakeHub struct {
	// sent has the room broadcasts, toUser the messages for single users.
	sent   []sentMessage
	toUser []userMessage
	// calls has every call in order, e.g. "Broadcast <group>" or
	// "JoinGroup <user> <group>", so tests can check the order of room
	// changes and messages.
	calls []string
}

type sentMessage struct {
	groupID uuid.UUID
	msg     []byte
}

type userMessage struct {
	userID uuid.UUID
	msg    []byte
}

func (h *fakeHub) Broadcast(groupID uuid.UUID, msg []byte) {
	h.sent = append(h.sent, sentMessage{groupID, msg})
	h.calls = append(h.calls, "Broadcast "+groupID.String())
}

func (h *fakeHub) SendToUser(userID uuid.UUID, msg []byte) {
	h.toUser = append(h.toUser, userMessage{userID, msg})
	h.calls = append(h.calls, "SendToUser "+userID.String())
}

func (h *fakeHub) JoinGroup(userID, groupID uuid.UUID) {
	h.calls = append(h.calls, "JoinGroup "+userID.String()+" "+groupID.String())
}

func (h *fakeHub) LeaveGroup(userID, groupID uuid.UUID) {
	h.calls = append(h.calls, "LeaveGroup "+userID.String()+" "+groupID.String())
}

func (h *fakeHub) RemoveGroup(groupID uuid.UUID) {
	h.calls = append(h.calls, "RemoveGroup "+groupID.String())
}

// requireOneBroadcast checks that exactly one message went to the group and
// returns it decoded one level deep.
func requireOneBroadcast(t *testing.T, hub *fakeHub) (raw []byte, top, payload map[string]json.RawMessage) {
	t.Helper()
	if len(hub.sent) != 1 {
		t.Fatalf("broadcast %d messages, want 1", len(hub.sent))
	}
	if hub.sent[0].groupID != testGroupID {
		t.Errorf("group = %s, want %s", hub.sent[0].groupID, testGroupID)
	}
	raw = hub.sent[0].msg
	top, payload = decodeMessage(t, raw)
	return raw, top, payload
}

// decodeMessage decodes an envelope one level deep.
func decodeMessage(t *testing.T, raw []byte) (top, payload map[string]json.RawMessage) {
	t.Helper()
	if err := json.Unmarshal(raw, &top); err != nil {
		t.Fatalf("message %s is not JSON: %v", raw, err)
	}
	if err := json.Unmarshal(top["payload"], &payload); err != nil {
		t.Fatalf("payload %s is not an object: %v", top["payload"], err)
	}
	return top, payload
}

// requireKeys checks the exact set of keys of a JSON object.
func requireKeys(t *testing.T, what string, got map[string]json.RawMessage, want ...string) {
	t.Helper()
	keys := make([]string, 0, len(got))
	for k := range got {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	slices.Sort(want)
	if !slices.Equal(keys, want) {
		t.Errorf("%s keys = %v, want %v", what, keys, want)
	}
}

func requireString(t *testing.T, what string, raw json.RawMessage, want string) {
	t.Helper()
	var got string
	if err := json.Unmarshal(raw, &got); err != nil || got != want {
		t.Errorf("%s = %s, want %q", what, raw, want)
	}
}

func TestBroadcaster_ItemChanged(t *testing.T) {
	hub := &fakeHub{}
	b := &Broadcaster{hub: hub}
	it := testItem()

	b.ItemChanged(context.Background(), testGroupID, testMemberID, it)

	raw, top, payload := requireOneBroadcast(t, hub)
	requireKeys(t, "message", top, "type", "payload")
	requireKeys(t, "payload", payload, "actorId", "groupId", "item")
	requireString(t, "type", top["type"], "itemChanged")
	requireString(t, "actorId", payload["actorId"], testMemberID.String())
	requireString(t, "groupId", payload["groupId"], testGroupID.String())

	var got struct {
		ServerSeq int64             `json:"serverSeq"`
		UpdatedBy *uuid.UUID        `json:"updatedBy"`
		UpdatedAt string            `json:"updatedAt"`
		Clocks    map[string]string `json:"clocks"`
	}
	if err := json.Unmarshal(payload["item"], &got); err != nil {
		t.Fatalf("item %s: %v", payload["item"], err)
	}
	if got.ServerSeq != it.ServerSeq {
		t.Errorf("item.serverSeq = %d, want %d", got.ServerSeq, it.ServerSeq)
	}
	if got.UpdatedBy == nil || *got.UpdatedBy != *it.UpdatedBy || got.UpdatedAt == "" {
		t.Errorf("item.updatedBy, updatedAt = %v, %q; want %v and non-empty", got.UpdatedBy, got.UpdatedAt, it.UpdatedBy)
	}
	if got.Clocks["name"] != "0000019a2b3c4d5e-0000-anna" || got.Clocks["checked"] != "0000019a2b3c4d62-0000-ben" {
		t.Errorf("item.clocks = %v", got.Clocks)
	}
	requireUTCTimestamps(t, raw)
}

func TestBroadcaster_ItemsChanged(t *testing.T) {
	hub := &fakeHub{}
	b := &Broadcaster{hub: hub}
	first, second := testItem(), testItem()
	second.ID = uuid.MustParse("0190a8c4-0000-7000-8000-0000000000f2")
	second.ServerSeq = 43
	second.RecipeID = nil

	b.ItemsChanged(context.Background(), testGroupID, testMemberID, []item.Item{first, second})

	raw, top, payload := requireOneBroadcast(t, hub)
	requireKeys(t, "message", top, "type", "payload")
	requireKeys(t, "payload", payload, "actorId", "groupId", "items")
	requireString(t, "type", top["type"], "itemsChanged")
	requireString(t, "actorId", payload["actorId"], testMemberID.String())
	requireString(t, "groupId", payload["groupId"], testGroupID.String())
	requireUTCTimestamps(t, raw)

	// Every item looks exactly as in an itemChanged of its own.
	var items []json.RawMessage
	if err := json.Unmarshal(payload["items"], &items); err != nil || len(items) != 2 {
		t.Fatalf("items = %s, %v, want two", payload["items"], err)
	}
	for i, it := range []item.Item{first, second} {
		single := &fakeHub{}
		(&Broadcaster{hub: single}).ItemChanged(context.Background(), testGroupID, testMemberID, it)
		_, _, want := requireOneBroadcast(t, single)
		if string(items[i]) != string(want["item"]) {
			t.Errorf("item %d = %s, want %s", i, items[i], want["item"])
		}
	}
}

func TestBroadcaster_ItemDeleted(t *testing.T) {
	hub := &fakeHub{}
	b := &Broadcaster{hub: hub}
	tombstone := testItem()
	tombstone.ServerSeq = 43

	b.ItemDeleted(context.Background(), testGroupID, testMemberID, tombstone)

	_, top, payload := requireOneBroadcast(t, hub)
	requireKeys(t, "message", top, "type", "payload")
	requireKeys(t, "payload", payload, "actorId", "groupId", "listId", "itemId", "serverSeq")
	requireString(t, "type", top["type"], "itemDeleted")
	requireString(t, "actorId", payload["actorId"], testMemberID.String())
	requireString(t, "groupId", payload["groupId"], testGroupID.String())
	requireString(t, "listId", payload["listId"], testListID.String())
	requireString(t, "itemId", payload["itemId"], testItemID.String())
	if got := string(payload["serverSeq"]); got != "43" {
		t.Errorf("serverSeq = %s, want 43", got)
	}
}

func TestBroadcaster_ItemsDeleted(t *testing.T) {
	hub := &fakeHub{}
	b := &Broadcaster{hub: hub}
	first, second := testItem(), testItem()
	first.ServerSeq = 43
	second.ID = uuid.MustParse("0190a8c4-0000-7000-8000-0000000000f2")
	second.ServerSeq = 44

	b.ItemsDeleted(context.Background(), testGroupID, testListID, testMemberID, []item.Item{first, second})

	_, top, payload := requireOneBroadcast(t, hub)
	requireKeys(t, "message", top, "type", "payload")
	requireKeys(t, "payload", payload, "actorId", "groupId", "listId", "items")
	requireString(t, "type", top["type"], "itemsDeleted")
	requireString(t, "actorId", payload["actorId"], testMemberID.String())
	requireString(t, "groupId", payload["groupId"], testGroupID.String())
	requireString(t, "listId", payload["listId"], testListID.String())
	want := fmt.Sprintf(`[{"itemId":%q,"serverSeq":43},{"itemId":%q,"serverSeq":44}]`, first.ID, second.ID)
	if got := string(payload["items"]); got != want {
		t.Errorf("items = %s, want %s", got, want)
	}
}

func TestBroadcaster_ActivityCreated(t *testing.T) {
	entryID := uuid.MustParse("0190a8c4-0000-7000-8000-0000000000e1")
	ts := time.Date(2026, 6, 15, 14, 0, 0, 0, testZone)

	t.Run("changed entry with detail and UTC timestamp", func(t *testing.T) {
		hub := &fakeHub{}
		b := &Broadcaster{hub: hub}
		actorID := testMemberID
		qty := 2.0
		unit := "l"
		itemName := "Hafermilch"

		b.ActivityCreated(context.Background(), activity.Entry{
			ID:        entryID,
			GroupID:   testGroupID,
			ListID:    testListID,
			ActorID:   &actorID,
			ActorName: "Anna Müller",
			Kind:      activity.KindChanged,
			ItemName:  &itemName,
			Detail: &activity.Detail{
				Fields:   []activity.ChangedField{activity.ChangedQuantity},
				Quantity: &qty,
				Unit:     &unit,
			},
			CreatedAt: ts,
		})

		raw, top, payload := requireOneBroadcast(t, hub)
		requireKeys(t, "message", top, "type", "payload")
		requireKeys(t, "payload", payload, "entry")
		requireString(t, "type", top["type"], "activityCreated")

		var entry map[string]json.RawMessage
		if err := json.Unmarshal(payload["entry"], &entry); err != nil {
			t.Fatalf("entry %s: %v", payload["entry"], err)
		}
		requireKeys(t, "entry", entry,
			"id", "groupId", "listId", "actorId", "actorName", "actorAvatarUrl",
			"kind", "itemName", "listName", "detail", "createdAt",
		)
		requireString(t, "entry.id", entry["id"], entryID.String())
		requireString(t, "entry.groupId", entry["groupId"], testGroupID.String())
		requireString(t, "entry.listId", entry["listId"], testListID.String())
		requireString(t, "entry.actorId", entry["actorId"], testMemberID.String())
		requireString(t, "entry.actorName", entry["actorName"], "Anna Müller")
		if got := string(entry["actorAvatarUrl"]); got != "null" {
			t.Errorf("entry.actorAvatarUrl = %s, want null", got)
		}
		requireString(t, "entry.kind", entry["kind"], "changed")
		requireString(t, "entry.itemName", entry["itemName"], "Hafermilch")
		if got := string(entry["listName"]); got != "null" {
			t.Errorf("entry.listName = %s, want null", got)
		}
		requireString(t, "entry.createdAt", entry["createdAt"], "2026-06-15T13:00:00Z")

		var detail struct {
			Fields   []string `json:"fields"`
			Quantity *float64 `json:"quantity"`
			Unit     *string  `json:"unit"`
		}
		if err := json.Unmarshal(entry["detail"], &detail); err != nil {
			t.Fatalf("detail %s: %v", entry["detail"], err)
		}
		if !slices.Equal(detail.Fields, []string{"quantity"}) || detail.Quantity == nil || *detail.Quantity != 2 || detail.Unit == nil || *detail.Unit != "l" {
			t.Errorf("detail = %+v, want fields=[quantity] quantity=2 unit=l", detail)
		}
		requireUTCTimestamps(t, raw)
	})

	t.Run("recipeAdded without the clock of the batch", func(t *testing.T) {
		hub := &fakeHub{}
		b := &Broadcaster{hub: hub}
		b.ActivityCreated(context.Background(), activity.Entry{
			ID:      entryID,
			GroupID: testGroupID,
			ListID:  testListID,
			Kind:    activity.KindRecipeAdded,
			Detail: &activity.Detail{Count: ptr(3), RecipeID: ptr(testRecipeID), RecipeName: ptr("Linsensuppe"),
				BatchClock: ptr("0000019a2b3c4d5e-0001-3f2a9c")},
			CreatedAt: ts,
		})

		_, _, payload := requireOneBroadcast(t, hub)
		var entry struct {
			Detail map[string]json.RawMessage `json:"detail"`
		}
		if err := json.Unmarshal(payload["entry"], &entry); err != nil {
			t.Fatalf("entry %s: %v", payload["entry"], err)
		}
		requireKeys(t, "detail", entry.Detail, "count", "recipeId", "recipeName")
	})

	t.Run("null serialization for added and checkedRemoved", func(t *testing.T) {
		actorID := testMemberID
		itemName := "Milch"
		count := 3

		hub := &fakeHub{}
		b := &Broadcaster{hub: hub}
		b.ActivityCreated(context.Background(), activity.Entry{
			ID:        entryID,
			GroupID:   testGroupID,
			ListID:    testListID,
			ActorID:   &actorID,
			ActorName: "Anna",
			Kind:      activity.KindAdded,
			ItemName:  &itemName,
			CreatedAt: ts,
		})
		_, _, payload := requireOneBroadcast(t, hub)
		var added map[string]json.RawMessage
		if err := json.Unmarshal(payload["entry"], &added); err != nil {
			t.Fatalf("added entry: %v", err)
		}
		if got := string(added["detail"]); got != "null" {
			t.Errorf("added.detail = %s, want null", got)
		}

		hub2 := &fakeHub{}
		b2 := &Broadcaster{hub: hub2}
		b2.ActivityCreated(context.Background(), activity.Entry{
			ID:        entryID,
			GroupID:   testGroupID,
			ListID:    testListID,
			ActorID:   &actorID,
			ActorName: "Anna",
			Kind:      activity.KindCheckedRemoved,
			Detail:    &activity.Detail{Count: &count},
			CreatedAt: ts,
		})
		_, _, payload2 := requireOneBroadcast(t, hub2)
		var removed map[string]json.RawMessage
		if err := json.Unmarshal(payload2["entry"], &removed); err != nil {
			t.Fatalf("checkedRemoved entry: %v", err)
		}
		if got := string(removed["itemName"]); got != "null" {
			t.Errorf("checkedRemoved.itemName = %s, want null", got)
		}
		if got := string(removed["detail"]); got != `{"count":3}` {
			t.Errorf("checkedRemoved.detail = %s, want {\"count\":3}", got)
		}
	})
}

func TestBroadcaster_dropsUnencodableMessage(t *testing.T) {
	hub := &fakeHub{}
	b := &Broadcaster{hub: hub}
	it := testItem()
	// encoding/json refuses NaN, so the message cannot be built.
	it.Quantity = ptr(math.NaN())

	b.ItemChanged(context.Background(), testGroupID, testMemberID, it)

	if len(hub.sent) != 0 {
		t.Errorf("broadcast %d messages, want none", len(hub.sent))
	}
}
