package item

import (
	"context"
	"errors"
	"maps"
	"math"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/activity"
	"tuolino/internal/list"
	"tuolino/internal/recipe"
	"tuolino/internal/suggestion"
)

var errRepo = errors.New("repository failure")

// fakeRepo keeps items in a map and applies updates like the SQL does.
type fakeRepo struct {
	items map[uuid.UUID]Item
	// fail makes every method return errRepo.
	fail bool
	// failCommit makes InTx return errRepo after fn has run, like a commit
	// that fails.
	failCommit bool
	// failActivity makes RecordActivity return errRepo.
	failActivity bool
	// failHistory makes RecordHistory, RecordHistoryRename and UpdateHistoryQuantity return errRepo.
	failHistory bool
	seq         int64
	// cutoff is the one of the last DeleteTombstones.
	cutoff time.Time
	// activities collects the entries written via RecordActivity.
	activities []activity.NewEntry
	// batches has the group and the clock of every recorded batch. Unlike
	// activities no test clears it.
	batches []fakeBatch
	// historyRecords collects the entries written via RecordHistory.
	historyRecords []suggestion.Record
	// historyRenames collects the entries written via RecordHistoryRename.
	historyRenames []suggestion.Record
	// historyUpdates collects the updates written via UpdateHistoryQuantity.
	historyUpdates []suggestion.QuantityUpdate
	// historyUses collects the uses written via RecordHistoryUses.
	historyUses []suggestion.Uses
	// lists are the ones the service sees through ListAccess.
	lists fakeLists
	// failListArchived makes ListArchived return errRepo.
	failListArchived bool
	// goneLists are lists deleted after the service checked the access.
	goneLists map[uuid.UUID]bool
	// recipes are the ones the actor may read.
	recipes map[uuid.UUID]recipe.Source
}

type fakeBatch struct {
	groupID uuid.UUID
	clock   string
}

func newFakeRepo() *fakeRepo {
	return &fakeRepo{items: map[uuid.UUID]Item{}}
}

// InTx takes back what fn stored if it fails, like the rollback of a real
// transaction.
func (r *fakeRepo) InTx(_ context.Context, fn func(tx Repository) error) error {
	if r.fail {
		return errRepo
	}
	before := *r
	before.items = maps.Clone(r.items)
	err := fn(r)
	if err == nil && r.failCommit {
		err = errRepo
	}
	if err != nil {
		*r = before
	}
	return err
}

func (r *fakeRepo) KeepGroup(context.Context, uuid.UUID, uuid.UUID) error {
	if r.fail {
		return errRepo
	}
	return nil
}

func (r *fakeRepo) LockList(_ context.Context, _, _, listID uuid.UUID) error {
	if r.fail {
		return errRepo
	}
	if r.goneLists[listID] {
		return ErrListNotFound
	}
	return nil
}

func (r *fakeRepo) ListArchived(_ context.Context, groupID, listID uuid.UUID) (bool, error) {
	if r.fail || r.failListArchived {
		return false, errRepo
	}
	if _, ok := r.lists.access[listID]; !ok || r.goneLists[listID] || r.lists.groupOf(listID) != groupID {
		return false, ErrListNotFound
	}
	return r.lists.archived[listID], nil
}

func (r *fakeRepo) HasBatch(_ context.Context, groupID uuid.UUID, clock HLC) (bool, error) {
	if r.fail {
		return false, errRepo
	}
	return slices.Contains(r.batches, fakeBatch{groupID, string(clock)}), nil
}

func (r *fakeRepo) LockInGroup(ctx context.Context, groupID uuid.UUID, itemIDs []uuid.UUID) ([]Item, error) {
	return r.ListInGroup(ctx, groupID, itemIDs)
}

func (r *fakeRepo) ListInGroup(_ context.Context, groupID uuid.UUID, itemIDs []uuid.UUID) ([]Item, error) {
	if r.fail {
		return nil, errRepo
	}
	var out []Item
	for _, id := range itemIDs {
		it, ok := r.items[id]
		if !ok {
			continue
		}
		if r.lists.groupOf(it.ListID) == groupID {
			out = append(out, it)
		}
	}
	return out, nil
}

func (r *fakeRepo) RecipeSource(_ context.Context, _, _, recipeID uuid.UUID) (recipe.Source, error) {
	if r.fail {
		return recipe.Source{}, errRepo
	}
	source, ok := r.recipes[recipeID]
	if !ok {
		return recipe.Source{}, recipe.ErrNotFound
	}
	return source, nil
}

func (r *fakeRepo) Create(_ context.Context, it Item) (Item, error) {
	if r.fail {
		return Item{}, errRepo
	}
	if _, exists := r.items[it.ID]; exists {
		return Item{}, ErrIDTaken
	}
	it.CreatedAt = at
	it.UpdatedBy = it.CreatedBy
	it.UpdatedAt = it.CreatedAt
	r.seq++
	it.ServerSeq = r.seq
	r.items[it.ID] = it
	return it, nil
}

func (r *fakeRepo) Get(_ context.Context, itemID uuid.UUID) (Item, error) {
	if r.fail {
		return Item{}, errRepo
	}
	it, ok := r.items[itemID]
	if !ok {
		return Item{}, ErrNotFound
	}
	return it, nil
}

func (r *fakeRepo) GetForUpdate(ctx context.Context, itemID uuid.UUID) (Item, error) {
	return r.Get(ctx, itemID)
}

func (r *fakeRepo) ListForList(_ context.Context, listID uuid.UUID) ([]Item, error) {
	if r.fail {
		return nil, errRepo
	}
	var out []Item
	for _, it := range r.items {
		if it.ListID == listID && !it.Deleted() {
			out = append(out, it)
		}
	}
	return out, nil
}

func (r *fakeRepo) ListForLists(ctx context.Context, listIDs []uuid.UUID) ([]Item, error) {
	var out []Item
	for _, id := range listIDs {
		items, err := r.ListForList(ctx, id)
		if err != nil {
			return nil, err
		}
		out = append(out, items...)
	}
	return out, nil
}

// MaxSortKey compares the keys as bytes, like the C collation of the column.
func (r *fakeRepo) MaxSortKey(_ context.Context, listID uuid.UUID) (string, error) {
	if r.fail {
		return "", errRepo
	}
	last := ""
	for _, it := range r.items {
		if it.ListID == listID && !it.Deleted() && it.SortKey > last {
			last = it.SortKey
		}
	}
	return last, nil
}

func (r *fakeRepo) Apply(_ context.Context, itemID uuid.UUID, u Update) (Item, error) {
	it, err := r.Get(context.Background(), itemID)
	if err != nil {
		return Item{}, err
	}
	if u.ListID.Set {
		it.ListID = u.ListID.Value
	}
	if u.Name.Set {
		it.Name = u.Name.Value
	}
	if u.Quantity.Set {
		it.Quantity = u.Quantity.Value
	}
	if u.Unit.Set {
		it.Unit = u.Unit.Value
	}
	if u.Note.Set {
		it.Note = u.Note.Value
	}
	if u.Checked.Set {
		it.Checked, it.CheckedBy, it.CheckedAt = u.Checked.Value, u.CheckedBy, u.CheckedAt
	}
	if u.SortKey.Set {
		it.SortKey = u.SortKey.Value
	}
	it.UpdatedBy = u.UpdatedBy
	it.UpdatedAt = u.UpdatedAt
	merged := Clocks{}
	for f, c := range it.Clocks {
		merged[f] = c
	}
	for f, c := range u.Clocks {
		merged[f] = c
	}
	it.Clocks = merged
	r.seq++
	it.ServerSeq = r.seq
	r.items[itemID] = it
	return it, nil
}

func (r *fakeRepo) MarkDeleted(ctx context.Context, itemID uuid.UUID) (Item, error) {
	it, err := r.Get(ctx, itemID)
	if err != nil {
		return Item{}, err
	}
	if !it.Deleted() {
		deletedAt := at
		it.DeletedAt = &deletedAt
		r.seq++
		it.ServerSeq = r.seq
		r.items[itemID] = it
	}
	return it, nil
}

func (r *fakeRepo) DeleteTombstones(_ context.Context, cutoff time.Time) (int64, error) {
	if r.fail {
		return 0, errRepo
	}
	r.cutoff = cutoff
	var n int64
	for id, it := range r.items {
		if it.DeletedAt != nil && it.DeletedAt.Before(cutoff) {
			delete(r.items, id)
			n++
		}
	}
	return n, nil
}

func (r *fakeRepo) MarkCheckedDeleted(_ context.Context, listID uuid.UUID, itemIDs []uuid.UUID) ([]Item, error) {
	if r.fail {
		return nil, errRepo
	}
	var out []Item
	for _, id := range itemIDs {
		it, ok := r.items[id]
		if !ok || it.ListID != listID || !it.Checked || it.Deleted() {
			continue
		}
		deletedAt := at
		it.DeletedAt = &deletedAt
		r.seq++
		it.ServerSeq = r.seq
		r.items[id] = it
		out = append(out, it)
	}
	return out, nil
}

func (r *fakeRepo) Tombstones(_ context.Context, listID uuid.UUID, itemIDs []uuid.UUID) ([]Item, error) {
	if r.fail {
		return nil, errRepo
	}
	var out []Item
	for _, id := range itemIDs {
		if it, ok := r.items[id]; ok && it.ListID == listID && it.Deleted() {
			out = append(out, it)
		}
	}
	return out, nil
}

func (r *fakeRepo) RecordActivity(_ context.Context, entry activity.NewEntry) (activity.Entry, error) {
	if r.fail || r.failActivity {
		return activity.Entry{}, errRepo
	}
	r.activities = append(r.activities, entry)
	if entry.Detail != nil && entry.Detail.BatchClock != nil {
		r.batches = append(r.batches, fakeBatch{entry.GroupID, *entry.Detail.BatchClock})
	}
	return activity.Entry{
		ID:             uuid.New(),
		GroupID:        entry.GroupID,
		ListID:         entry.ListID,
		ActorID:        entry.ActorID,
		ActorName:      "Anna",
		ActorAvatarURL: "https://example.com/anna.png",
		Kind:           entry.Kind,
		ItemName:       entry.ItemName,
		Detail:         entry.Detail,
		CreatedAt:      entry.CreatedAt,
	}, nil
}

func (r *fakeRepo) RecordHistory(_ context.Context, rec suggestion.Record) error {
	if r.fail || r.failHistory {
		return errRepo
	}
	r.historyRecords = append(r.historyRecords, rec)
	return nil
}

func (r *fakeRepo) RecordHistoryUses(_ context.Context, uses suggestion.Uses) error {
	if r.fail || r.failHistory {
		return errRepo
	}
	r.historyUses = append(r.historyUses, uses)
	return nil
}

func (r *fakeRepo) RecordHistoryRename(_ context.Context, rec suggestion.Record) error {
	if r.fail || r.failHistory {
		return errRepo
	}
	r.historyRenames = append(r.historyRenames, rec)
	return nil
}

func (r *fakeRepo) UpdateHistoryQuantity(_ context.Context, upd suggestion.QuantityUpdate) error {
	if r.fail || r.failHistory {
		return errRepo
	}
	r.historyUpdates = append(r.historyUpdates, upd)
	return nil
}

// fakeGroupID is the group every fake list belongs to.
var fakeGroupID = uuid.MustParse("0190a8c4-0000-7000-8000-0000000000a1")

// publishedEvent is one call to the publisher.
type publishedEvent struct {
	kind    string // "changed" or "deleted"
	groupID uuid.UUID
	actor   uuid.UUID
	item    Item
}

// publishedBatch is one call to ItemsDeleted.
type publishedBatch struct {
	groupID    uuid.UUID
	listID     uuid.UUID
	actor      uuid.UUID
	tombstones []Item
}

// publishedItems is one call to ItemsChanged.
type publishedItems struct {
	groupID uuid.UUID
	actor   uuid.UUID
	items   []Item
}

// fakePublisher records what the service publishes.
type fakePublisher struct {
	events     []publishedEvent
	batches    []publishedBatch
	changed    []publishedItems
	activities []activity.Entry
	// calls records every publisher method call in order so tests can verify
	// that item events are published before activityCreated events.
	calls []string
}

func (p *fakePublisher) reset() {
	p.events = nil
	p.batches = nil
	p.changed = nil
	p.activities = nil
	p.calls = nil
}

func (p *fakePublisher) ItemChanged(_ context.Context, groupID, actor uuid.UUID, it Item) {
	p.events = append(p.events, publishedEvent{"changed", groupID, actor, it})
	p.calls = append(p.calls, "ItemChanged")
}

func (p *fakePublisher) ItemsChanged(_ context.Context, groupID, actor uuid.UUID, items []Item) {
	p.changed = append(p.changed, publishedItems{groupID, actor, items})
	p.calls = append(p.calls, "ItemsChanged")
}

func (p *fakePublisher) ItemDeleted(_ context.Context, groupID, actor uuid.UUID, it Item) {
	p.events = append(p.events, publishedEvent{"deleted", groupID, actor, it})
	p.calls = append(p.calls, "ItemDeleted")
}

func (p *fakePublisher) ItemsDeleted(_ context.Context, groupID, listID, actor uuid.UUID, tombstones []Item) {
	p.batches = append(p.batches, publishedBatch{groupID, listID, actor, tombstones})
	p.calls = append(p.calls, "ItemsDeleted")
}

func (p *fakePublisher) ActivityCreated(_ context.Context, entry activity.Entry) {
	p.activities = append(p.activities, entry)
	p.calls = append(p.calls, "ActivityCreated:"+string(entry.Kind))
}

// fakeLists says which users may see which lists. A list belongs to
// fakeGroupID unless groups says otherwise; a user who sees none of them is
// outside the group.
type fakeLists struct {
	access   map[uuid.UUID]map[uuid.UUID]bool
	archived map[uuid.UUID]bool
	// groups maps a list to its group, for the lists of another household.
	groups map[uuid.UUID]uuid.UUID
	// members are users in the group who see no list at all, so the group is
	// not "not found" for them; it just has no lists.
	members map[uuid.UUID]bool
}

func (l fakeLists) groupOf(listID uuid.UUID) uuid.UUID {
	if g, ok := l.groups[listID]; ok {
		return g
	}
	return fakeGroupID
}

func (l fakeLists) Get(_ context.Context, actor, listID uuid.UUID) (list.List, error) {
	if !l.access[listID][actor] {
		return list.List{}, list.ErrNotFound
	}
	found := list.List{ID: listID, GroupID: l.groupOf(listID)}
	if l.archived[listID] {
		archivedAt := at
		found.ArchivedAt = &archivedAt
	}
	return found, nil
}

func (l fakeLists) ListForGroup(_ context.Context, actor, groupID uuid.UUID, includeArchived bool) ([]list.List, error) {
	var seen, out []list.List
	for id, users := range l.access {
		if !users[actor] || groupID != fakeGroupID {
			continue
		}
		seen = append(seen, list.List{ID: id, GroupID: fakeGroupID})
		if includeArchived || !l.archived[id] {
			out = append(out, list.List{ID: id, GroupID: fakeGroupID})
		}
	}
	if len(seen) == 0 && (!l.members[actor] || groupID != fakeGroupID) {
		return nil, list.ErrNotFound
	}
	return out, nil
}

// serverNow is the time of the server in the tests: an hour after the
// clocks the tests start with, so clocks a few minutes apart are not limited
// as "too far ahead".
var serverNow = at.Add(time.Hour)

type fixture struct {
	svc      *Service
	repo     *fakeRepo
	lists    fakeLists
	pub      *fakePublisher
	listID   uuid.UUID
	otherID  uuid.UUID // a list the member cannot see
	member   uuid.UUID
	outsider uuid.UUID
}

func newFixture() fixture {
	f := fixture{
		repo:     newFakeRepo(),
		pub:      &fakePublisher{},
		listID:   uuid.New(),
		otherID:  uuid.New(),
		member:   uuid.New(),
		outsider: uuid.New(),
	}
	f.lists = fakeLists{
		access: map[uuid.UUID]map[uuid.UUID]bool{
			f.listID:  {f.member: true},
			f.otherID: {f.outsider: true},
		},
		archived: map[uuid.UUID]bool{},
		groups:   map[uuid.UUID]uuid.UUID{},
		members:  map[uuid.UUID]bool{},
	}
	f.repo.lists = f.lists
	f.svc = NewService(f.repo, f.lists, f.pub)
	f.svc.now = func() time.Time { return serverNow }
	return f
}

func (f fixture) clock(t *testing.T, minutes int, node string) HLC {
	t.Helper()
	return mustHLC(t, at.Add(time.Duration(minutes)*time.Minute), 0, node)
}

// create stores an item "Milch" with quantity 1 at minute 0 through the
// service.
func (f fixture) create(t *testing.T) Item {
	t.Helper()
	it, err := f.svc.Create(context.Background(), f.member, f.listID,
		NewItem{ID: uuid.New(), Name: "Milch", Quantity: ptr(1.0)}, f.clock(t, 0, "anna"))
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	return it
}

func ptr[T any](v T) *T { return &v }

func TestService_Create(t *testing.T) {
	ctx := context.Background()

	t.Run("stores the item and stamps every field with the clock", func(t *testing.T) {
		f := newFixture()
		clock := f.clock(t, 0, "anna")
		id := uuid.New()

		it, err := f.svc.Create(ctx, f.member, f.listID, NewItem{
			ID: id, Name: "  Mehl ", Quantity: ptr(0.5), Unit: ptr(UnitKilogram), Note: ptr(" Typ 405 "),
		}, clock)

		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		if it.ID != id || it.ListID != f.listID || it.Name != "Mehl" || *it.Quantity != 0.5 ||
			*it.Unit != UnitKilogram || *it.Note != "Typ 405" || it.Checked || it.Deleted() {
			t.Errorf("Create() = %+v", it)
		}
		if it.CreatedBy == nil || *it.CreatedBy != f.member {
			t.Errorf("CreatedBy = %v, want the member", it.CreatedBy)
		}
		if it.UpdatedBy == nil || *it.UpdatedBy != f.member || !it.UpdatedAt.Equal(it.CreatedAt) {
			t.Errorf("UpdatedBy, UpdatedAt = %v, %v; want %v, %v", it.UpdatedBy, it.UpdatedAt, f.member, it.CreatedAt)
		}
		for _, field := range []Field{FieldName, FieldQuantity, FieldUnit, FieldNote, FieldChecked, FieldList, FieldSortKey} {
			if it.Clocks[field] != clock {
				t.Errorf("clock of %s = %q, want %q", field, it.Clocks[field], clock)
			}
		}
	})

	t.Run("a blank note is no note", func(t *testing.T) {
		f := newFixture()
		it, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: uuid.New(), Name: "Mehl", Note: ptr("   ")}, f.clock(t, 0, "anna"))
		if err != nil || it.Note != nil {
			t.Errorf("Create() = %+v, %v, want no note", it, err)
		}
	})

	t.Run("a clock far in the future is set to now", func(t *testing.T) {
		f := newFixture()
		wrong := mustHLC(t, at.AddDate(1, 0, 0), 7, "anna")
		it, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: uuid.New(), Name: "Mehl"}, wrong)
		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		if want := mustHLC(t, serverNow, 7, "anna"); it.Clocks[FieldName] != want {
			t.Errorf("clock = %q, want %q", it.Clocks[FieldName], want)
		}
	})

	t.Run("outsider and unknown list are not found", func(t *testing.T) {
		f := newFixture()
		for name, tc := range map[string]struct{ actor, list uuid.UUID }{
			"outsider":     {f.outsider, f.listID},
			"unknown list": {f.member, uuid.New()},
		} {
			_, err := f.svc.Create(ctx, tc.actor, tc.list, NewItem{ID: uuid.New(), Name: "Mehl"}, f.clock(t, 0, "a"))
			if !errors.Is(err, ErrNotFound) {
				t.Errorf("%s: error = %v, want %v", name, err, ErrNotFound)
			}
		}
		if len(f.repo.items) != 0 {
			t.Errorf("stored %d items, want none", len(f.repo.items))
		}
	})

	t.Run("outsider learns nothing about the rules", func(t *testing.T) {
		f := newFixture()
		_, err := f.svc.Create(ctx, f.outsider, f.listID, NewItem{ID: uuid.Nil, Name: ""}, "nonsense")
		if !errors.Is(err, ErrNotFound) {
			t.Errorf("error = %v, want %v", err, ErrNotFound)
		}
	})

	t.Run("invalid input", func(t *testing.T) {
		tests := []struct {
			name    string
			item    NewItem
			clock   HLC
			wantErr error
		}{
			{"zero id", NewItem{ID: uuid.Nil, Name: "Mehl"}, "", ErrInvalidID},
			{"empty name", NewItem{ID: uuid.New(), Name: " "}, "", ErrInvalidName},
			{"name at the limit", NewItem{ID: uuid.New(), Name: strings.Repeat("ä", MaxNameLength)}, "", nil},
			{"name over the limit", NewItem{ID: uuid.New(), Name: strings.Repeat("ä", MaxNameLength+1)}, "", ErrInvalidName},
			{"NUL character in the name", NewItem{ID: uuid.New(), Name: "E\x00i"}, "", ErrInvalidName},
			{"quantity zero", NewItem{ID: uuid.New(), Name: "a", Quantity: ptr(0.0)}, "", ErrInvalidQuantity},
			{"quantity negative", NewItem{ID: uuid.New(), Name: "a", Quantity: ptr(-1.0)}, "", ErrInvalidQuantity},
			{"quantity NaN", NewItem{ID: uuid.New(), Name: "a", Quantity: ptr(math.NaN())}, "", ErrInvalidQuantity},
			{"quantity infinite", NewItem{ID: uuid.New(), Name: "a", Quantity: ptr(math.Inf(1))}, "", ErrInvalidQuantity},
			{"quantity at the limit", NewItem{ID: uuid.New(), Name: "a", Quantity: ptr(float64(MaxQuantity))}, "", nil},
			{"quantity over the limit", NewItem{ID: uuid.New(), Name: "a", Quantity: ptr(float64(MaxQuantity) + 1)}, "", ErrInvalidQuantity},
			{"unknown unit", NewItem{ID: uuid.New(), Name: "a", Unit: ptr(Unit("cup"))}, "", ErrInvalidUnit},
			{"note over the limit", NewItem{ID: uuid.New(), Name: "a", Note: ptr(strings.Repeat("a", MaxNoteLength+1))}, "", ErrInvalidNote},
			{"NUL character in the note", NewItem{ID: uuid.New(), Name: "a", Note: ptr("\x00")}, "", ErrInvalidNote},
			{"invalid clock", NewItem{ID: uuid.New(), Name: "a"}, "nonsense", ErrInvalidHLC},
			{"invalid sort key", NewItem{ID: uuid.New(), Name: "a", SortKey: Some("a00")}, "", ErrInvalidSortKey},
			{"sort key over the limit", NewItem{ID: uuid.New(), Name: "a", SortKey: Some("a0" + strings.Repeat("V", 127))}, "", ErrInvalidSortKey},
			{"sort key with too long a positive integer", NewItem{ID: uuid.New(), Name: "a", SortKey: Some("e00000")}, "", ErrInvalidSortKey},
			{"sort key at the largest integer", NewItem{ID: uuid.New(), Name: "a", SortKey: Some(strings.Repeat("z", 27))}, "", ErrInvalidSortKey},
			{"sort key with too long a negative integer", NewItem{ID: uuid.New(), Name: "a", SortKey: Some("V000000")}, "", ErrInvalidSortKey},
			{"sort key at the largest accepted integer", NewItem{ID: uuid.New(), Name: "a", SortKey: Some("dzzzz")}, "", nil},
			{"sort key at the smallest accepted integer", NewItem{ID: uuid.New(), Name: "a", SortKey: Some("W0001")}, "", nil},
			// Left out appends; sent but empty is invalid, as in an update.
			{"empty sort key", NewItem{ID: uuid.New(), Name: "a", SortKey: Some("")}, "", ErrInvalidSortKey},
		}
		for _, tt := range tests {
			t.Run(tt.name, func(t *testing.T) {
				f := newFixture()
				clock := tt.clock
				if clock == "" {
					clock = f.clock(t, 0, "anna")
				}
				_, err := f.svc.Create(ctx, f.member, f.listID, tt.item, clock)
				if !errors.Is(err, tt.wantErr) {
					t.Errorf("error = %v, want %v", err, tt.wantErr)
				}
			})
		}
	})

	t.Run("the same ID in the same list is a repeated request", func(t *testing.T) {
		f := newFixture()
		first := f.create(t)

		// The retry carries other values: the stored item must win.
		again, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: first.ID, Name: "Etwas anderes"}, f.clock(t, 5, "anna"))

		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		if again.Name != "Milch" || again.ServerSeq != first.ServerSeq || len(f.repo.items) != 1 {
			t.Errorf("Create() again = %+v, want the stored item, %d items", again, len(f.repo.items))
		}
	})

	t.Run("an ID from another list is taken", func(t *testing.T) {
		f := newFixture()
		foreign := Item{ID: uuid.New(), ListID: f.otherID, Name: "Fremd"}
		f.repo.items[foreign.ID] = foreign

		_, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: foreign.ID, Name: "Mehl"}, f.clock(t, 0, "anna"))

		if !errors.Is(err, ErrIDTaken) {
			t.Errorf("error = %v, want %v", err, ErrIDTaken)
		}
		if f.repo.items[foreign.ID].Name != "Fremd" {
			t.Error("the foreign item was changed")
		}
	})

	t.Run("publishes the new item once with group and actor", func(t *testing.T) {
		f := newFixture()

		it := f.create(t)

		want := []publishedEvent{{"changed", fakeGroupID, f.member, it}}
		if !reflect.DeepEqual(f.pub.events, want) {
			t.Errorf("published %+v, want %+v", f.pub.events, want)
		}
	})

	t.Run("a repeated request publishes nothing", func(t *testing.T) {
		f := newFixture()
		first := f.create(t)
		f.pub.events = nil

		_, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: first.ID, Name: "Milch"}, f.clock(t, 5, "anna"))

		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		if len(f.pub.events) != 0 {
			t.Errorf("published %+v, want nothing", f.pub.events)
		}
	})

	t.Run("errors publish nothing", func(t *testing.T) {
		foreign := Item{ID: uuid.New(), ListID: uuid.New(), Name: "Fremd"}
		tests := []struct {
			name    string
			actor   func(f fixture) uuid.UUID
			item    NewItem
			setup   func(f fixture)
			wantErr error
		}{
			{"outsider", func(f fixture) uuid.UUID { return f.outsider }, NewItem{ID: uuid.New(), Name: "Mehl"}, nil, ErrNotFound},
			{"invalid input", nil, NewItem{ID: uuid.New(), Name: " "}, nil, ErrInvalidName},
			{"id of another list", nil, NewItem{ID: foreign.ID, Name: "Mehl"}, func(f fixture) { f.repo.items[foreign.ID] = foreign }, ErrIDTaken},
			{"repository failure", nil, NewItem{ID: uuid.New(), Name: "Mehl"}, func(f fixture) { f.repo.fail = true }, errRepo},
		}
		for _, tt := range tests {
			t.Run(tt.name, func(t *testing.T) {
				f := newFixture()
				if tt.setup != nil {
					tt.setup(f)
				}
				actor := f.member
				if tt.actor != nil {
					actor = tt.actor(f)
				}

				_, err := f.svc.Create(ctx, actor, f.listID, tt.item, f.clock(t, 0, "anna"))

				if !errors.Is(err, tt.wantErr) {
					t.Errorf("error = %v, want %v", err, tt.wantErr)
				}
				if len(f.pub.events) != 0 {
					t.Errorf("published %+v, want nothing", f.pub.events)
				}
			})
		}
	})

	t.Run("repository failure is passed on", func(t *testing.T) {
		f := newFixture()
		f.repo.fail = true
		_, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: uuid.New(), Name: "Mehl"}, f.clock(t, 0, "anna"))
		if !errors.Is(err, errRepo) {
			t.Errorf("error = %v, want %v", err, errRepo)
		}
	})
}

func TestService_Update(t *testing.T) {
	ctx := context.Background()

	t.Run("a newer change wins and takes the new clock", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		clock := f.clock(t, 1, "ben")

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some(" Hafermilch ")}, clock)

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if got.Name != "Hafermilch" || got.Clocks[FieldName] != clock || got.ServerSeq <= it.ServerSeq {
			t.Errorf("Update() = %+v", got)
		}
		if *got.Quantity != 1 || got.Clocks[FieldQuantity] != f.clock(t, 0, "anna") {
			t.Errorf("other fields changed: %+v", got)
		}
	})

	t.Run("an older change loses and the item stays as it is", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Alt")}, f.clock(t, -1, "ben"))

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if got.Name != "Milch" || got.ServerSeq != it.ServerSeq {
			t.Errorf("Update() = %+v, want the stored item untouched", got)
		}
	})

	t.Run("one change, one field wins and one loses", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		// The name is newer than the change that comes in later.
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Neu")}, f.clock(t, 10, "ben")); err != nil {
			t.Fatal(err)
		}

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Mittel"), Quantity: Some(ptr(3.0))}, f.clock(t, 5, "anna"))

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if got.Name != "Neu" || *got.Quantity != 3 {
			t.Errorf("Update() = name %q, quantity %v, want Neu and 3", got.Name, *got.Quantity)
		}
	})

	t.Run("changes to different fields both stay, whatever the order", func(t *testing.T) {
		for _, name := range []string{"quantity first", "checked first"} {
			t.Run(name, func(t *testing.T) {
				f := newFixture()
				it := f.create(t)
				quantity := func() error {
					_, err := f.svc.Update(ctx, f.member, it.ID, Change{Quantity: Some(ptr(2.0))}, f.clock(t, 1, "anna"))
					return err
				}
				checked := func() error {
					_, err := f.svc.Update(ctx, f.member, it.ID, Change{Checked: Some(true)}, f.clock(t, 2, "ben"))
					return err
				}
				first, second := quantity, checked
				if name == "checked first" {
					first, second = checked, quantity
				}
				if err := first(); err != nil {
					t.Fatal(err)
				}
				if err := second(); err != nil {
					t.Fatal(err)
				}

				got := f.repo.items[it.ID]
				if *got.Quantity != 2 || !got.Checked {
					t.Errorf("item = quantity %v, checked %t, want 2 and true", *got.Quantity, got.Checked)
				}
			})
		}
	})

	t.Run("checking records who and when, unchecking clears it", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)

		checked, err := f.svc.Update(ctx, f.member, it.ID, Change{Checked: Some(true)}, f.clock(t, 1, "ben"))
		if err != nil {
			t.Fatal(err)
		}
		if !checked.Checked || checked.CheckedBy == nil || *checked.CheckedBy != f.member ||
			checked.CheckedAt == nil || !checked.CheckedAt.Equal(serverNow) {
			t.Errorf("checked = %+v, want checked by the member at %v", checked, serverNow)
		}

		unchecked, err := f.svc.Update(ctx, f.member, it.ID, Change{Checked: Some(false)}, f.clock(t, 2, "ben"))
		if err != nil {
			t.Fatal(err)
		}
		if unchecked.Checked || unchecked.CheckedBy != nil || unchecked.CheckedAt != nil {
			t.Errorf("unchecked = %+v, want nobody and no time", unchecked)
		}
	})

	t.Run("records who changed the item last and when", func(t *testing.T) {
		tests := []struct {
			name          string
			setup         func(t *testing.T, f fixture, it Item)
			change        Change
			minutes       int
			wantUpdatedBy bool // true = ben, false = stays f.member
			wantNow       bool // true = serverNow, false = stays CreatedAt
			wantSameCheck bool // true = UpdatedAt matches CheckedAt
		}{
			{
				name: "winning edit", change: Change{Name: Some("Hafermilch")}, minutes: 1,
				wantUpdatedBy: true, wantNow: true,
			},
			{
				name: "checking", change: Change{Checked: Some(true)}, minutes: 1,
				wantUpdatedBy: true, wantNow: true, wantSameCheck: true,
			},
			{
				name: "unchecking",
				setup: func(t *testing.T, f fixture, it Item) {
					if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Checked: Some(true)}, f.clock(t, 1, "anna")); err != nil {
						t.Fatal(err)
					}
				},
				change: Change{Checked: Some(false)}, minutes: 2,
				wantUpdatedBy: true, wantNow: true,
			},
			{
				name: "mixed change where one field wins",
				setup: func(t *testing.T, f fixture, it Item) {
					if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Neu")}, f.clock(t, 10, "anna")); err != nil {
						t.Fatal(err)
					}
				},
				change: Change{Name: Some("Alt"), Quantity: Some(ptr(2.0))}, minutes: 5,
				wantUpdatedBy: true, wantNow: true,
			},
			{
				name: "losing change leaves both untouched", change: Change{Name: Some("Alt")}, minutes: -1,
				wantUpdatedBy: false, wantNow: false,
			},
			{
				name: "deleted item leaves both untouched",
				setup: func(t *testing.T, f fixture, it Item) {
					if _, err := f.svc.Delete(ctx, f.member, it.ID); err != nil {
						t.Fatal(err)
					}
				},
				change: Change{Name: Some("Zombie")}, minutes: 10,
				wantUpdatedBy: false, wantNow: false,
			},
		}
		for _, tt := range tests {
			t.Run(tt.name, func(t *testing.T) {
				f := newFixture()
				ben := uuid.New()
				f.lists.access[f.listID][ben] = true
				it := f.create(t)
				if tt.setup != nil {
					tt.setup(t, f, it)
				}
				updateTime := serverNow.Add(10 * time.Minute)
				f.svc.now = func() time.Time { return updateTime }

				got, err := f.svc.Update(ctx, ben, it.ID, tt.change, f.clock(t, tt.minutes, "ben"))
				if err != nil {
					t.Fatalf("Update() error = %v", err)
				}
				wantActor := f.member
				if tt.wantUpdatedBy {
					wantActor = ben
				}
				wantAt := it.CreatedAt
				if tt.wantNow {
					wantAt = updateTime
				}
				if got.UpdatedBy == nil || *got.UpdatedBy != wantActor {
					t.Errorf("UpdatedBy = %v, want %v", got.UpdatedBy, wantActor)
				}
				if !got.UpdatedAt.Equal(wantAt) {
					t.Errorf("UpdatedAt = %v, want %v", got.UpdatedAt, wantAt)
				}
				if tt.wantSameCheck && (got.CheckedAt == nil || !got.UpdatedAt.Equal(*got.CheckedAt)) {
					t.Errorf("UpdatedAt = %v, CheckedAt = %v; want equal", got.UpdatedAt, got.CheckedAt)
				}
			})
		}
	})

	t.Run("a lost check does not touch who checked", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Checked: Some(false)}, f.clock(t, 5, "anna")); err != nil {
			t.Fatal(err)
		}

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{Checked: Some(true)}, f.clock(t, 1, "ben"))

		if err != nil {
			t.Fatal(err)
		}
		if got.Checked || got.CheckedBy != nil {
			t.Errorf("item = %+v, want it still unchecked", got)
		}
	})

	t.Run("a field can be cleared", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{Quantity: Some[*float64](nil)}, f.clock(t, 1, "ben"))

		if err != nil {
			t.Fatal(err)
		}
		if got.Quantity != nil {
			t.Errorf("Quantity = %v, want nil", *got.Quantity)
		}
	})

	t.Run("a change to a deleted item is ignored", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		if _, err := f.svc.Delete(ctx, f.member, it.ID); err != nil {
			t.Fatal(err)
		}

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Zombie")}, f.clock(t, 100, "ben"))

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if !got.Deleted() || got.Name != "Milch" {
			t.Errorf("Update() = %+v, want the tombstone, unchanged", got)
		}
	})

	t.Run("a clock far in the future is limited to now", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		wrong := mustHLC(t, at.AddDate(1, 0, 0), 0, "ben")

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Neu")}, wrong)

		if err != nil {
			t.Fatal(err)
		}
		if want := mustHLC(t, serverNow, 0, "ben"); got.Clocks[FieldName] != want {
			t.Errorf("clock = %q, want %q", got.Clocks[FieldName], want)
		}
	})

	t.Run("a winning change publishes the stored item", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		f.pub.events = nil

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Hafermilch")}, f.clock(t, 1, "ben"))

		if err != nil {
			t.Fatal(err)
		}
		want := []publishedEvent{{"changed", fakeGroupID, f.member, got}}
		if !reflect.DeepEqual(f.pub.events, want) {
			t.Errorf("published %+v, want %+v", f.pub.events, want)
		}
		if got.ServerSeq <= it.ServerSeq {
			t.Errorf("serverSeq = %d, want more than %d", got.ServerSeq, it.ServerSeq)
		}
	})

	t.Run("a change that loses publishes nothing", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		f.pub.events = nil

		_, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Alt")}, f.clock(t, -1, "ben"))

		if err != nil {
			t.Fatal(err)
		}
		if len(f.pub.events) != 0 {
			t.Errorf("published %+v, want nothing", f.pub.events)
		}
	})

	t.Run("a change to a deleted item publishes nothing", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		if _, err := f.svc.Delete(ctx, f.member, it.ID); err != nil {
			t.Fatal(err)
		}
		f.pub.events = nil

		_, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Zombie")}, f.clock(t, 100, "ben"))

		if err != nil {
			t.Fatal(err)
		}
		if len(f.pub.events) != 0 {
			t.Errorf("published %+v, want nothing", f.pub.events)
		}
	})

	// The publish call comes after InTx returns. If it sat inside the
	// closure, it would run here before the commit failed.
	t.Run("a failed commit publishes nothing", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		f.pub.events = nil
		f.repo.failCommit = true

		_, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Neu")}, f.clock(t, 1, "ben"))

		if !errors.Is(err, errRepo) {
			t.Errorf("error = %v, want %v", err, errRepo)
		}
		if len(f.pub.events) != 0 {
			t.Errorf("published %+v, want nothing", f.pub.events)
		}
	})

	t.Run("errors publish nothing", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		f.pub.events = nil

		_, outsider := f.svc.Update(ctx, f.outsider, it.ID, Change{Name: Some("X")}, f.clock(t, 1, "ben"))
		_, invalid := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some(" ")}, f.clock(t, 1, "ben"))
		_, empty := f.svc.Update(ctx, f.member, it.ID, Change{}, f.clock(t, 1, "ben"))
		f.repo.fail = true
		_, failing := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("X")}, f.clock(t, 1, "ben"))

		for _, err := range []error{outsider, invalid, empty, failing} {
			if err == nil {
				t.Error("an update succeeded, want every one to fail")
			}
		}
		if len(f.pub.events) != 0 {
			t.Errorf("published %+v, want nothing", f.pub.events)
		}
	})

	t.Run("outsider and unknown item are not found", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		for name, tc := range map[string]struct{ actor, item uuid.UUID }{
			"outsider":     {f.outsider, it.ID},
			"unknown item": {f.member, uuid.New()},
		} {
			_, err := f.svc.Update(ctx, tc.actor, tc.item, Change{Name: Some("X")}, f.clock(t, 1, "ben"))
			if !errors.Is(err, ErrNotFound) {
				t.Errorf("%s: error = %v, want %v", name, err, ErrNotFound)
			}
		}
		if f.repo.items[it.ID].Name != "Milch" {
			t.Error("the item was changed")
		}
	})

	t.Run("invalid input", func(t *testing.T) {
		tests := []struct {
			name    string
			change  Change
			clock   HLC
			wantErr error
		}{
			{"nothing to change", Change{}, "", ErrEmptyChange},
			{"empty name", Change{Name: Some(" ")}, "", ErrInvalidName},
			{"NUL character in the name", Change{Name: Some("E\x00i")}, "", ErrInvalidName},
			{"quantity zero", Change{Quantity: Some(ptr(0.0))}, "", ErrInvalidQuantity},
			{"unknown unit", Change{Unit: Some(ptr(Unit("cup")))}, "", ErrInvalidUnit},
			{"note over the limit", Change{Note: Some(ptr(strings.Repeat("a", MaxNoteLength+1)))}, "", ErrInvalidNote},
			{"NUL character in the note", Change{Note: Some(ptr("\x00"))}, "", ErrInvalidNote},
			{"invalid clock", Change{Name: Some("X")}, "nonsense", ErrInvalidHLC},
			{"invalid sort key", Change{SortKey: Some("a 1")}, "", ErrInvalidSortKey},
			{"empty sort key", Change{SortKey: Some("")}, "", ErrInvalidSortKey},
			{"sort key over the limit", Change{Name: Some("X"), SortKey: Some("a0" + strings.Repeat("V", 127))}, "", ErrInvalidSortKey},
			{"sort key at the largest integer", Change{SortKey: Some(strings.Repeat("z", 27))}, "", ErrInvalidSortKey},
		}
		for _, tt := range tests {
			t.Run(tt.name, func(t *testing.T) {
				f := newFixture()
				it := f.create(t)
				clock := tt.clock
				if clock == "" {
					clock = f.clock(t, 1, "ben")
				}
				_, err := f.svc.Update(ctx, f.member, it.ID, tt.change, clock)
				if !errors.Is(err, tt.wantErr) {
					t.Errorf("error = %v, want %v", err, tt.wantErr)
				}
				if f.repo.items[it.ID].Name != "Milch" {
					t.Error("the item was changed")
				}
			})
		}
	})

	t.Run("outsider learns nothing about the rules", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		_, err := f.svc.Update(ctx, f.outsider, it.ID, Change{}, "nonsense")
		if !errors.Is(err, ErrNotFound) {
			t.Errorf("error = %v, want %v", err, ErrNotFound)
		}
	})

	t.Run("repository failure is passed on", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		f.repo.fail = true
		_, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("X")}, f.clock(t, 1, "ben"))
		if !errors.Is(err, errRepo) {
			t.Errorf("error = %v, want %v", err, errRepo)
		}
	})
}

func TestService_Delete(t *testing.T) {
	ctx := context.Background()

	t.Run("turns the item into a tombstone, twice is harmless", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)

		first, err := f.svc.Delete(ctx, f.member, it.ID)
		if err != nil || !first.Deleted() {
			t.Fatalf("Delete() = %+v, %v, want a tombstone", first, err)
		}
		if first.UpdatedBy == nil || *first.UpdatedBy != *it.UpdatedBy || !first.UpdatedAt.Equal(it.UpdatedAt) {
			t.Errorf("Delete() changed UpdatedBy/UpdatedAt: %v/%v, want %v/%v", first.UpdatedBy, first.UpdatedAt, it.UpdatedBy, it.UpdatedAt)
		}
		again, err := f.svc.Delete(ctx, f.member, it.ID)
		if err != nil || !again.Deleted() || again.ServerSeq != first.ServerSeq {
			t.Errorf("second Delete() = %+v, %v, want the same tombstone", again, err)
		}
	})

	t.Run("publishes the tombstone once, deleting twice publishes nothing more", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		f.pub.events = nil

		first, err := f.svc.Delete(ctx, f.member, it.ID)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.svc.Delete(ctx, f.member, it.ID); err != nil {
			t.Fatal(err)
		}

		want := []publishedEvent{{"deleted", fakeGroupID, f.member, first}}
		if !reflect.DeepEqual(f.pub.events, want) {
			t.Errorf("published %+v, want %+v", f.pub.events, want)
		}
	})

	t.Run("outsider and unknown item publish nothing", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		f.pub.events = nil

		_, outsider := f.svc.Delete(ctx, f.outsider, it.ID)
		_, unknown := f.svc.Delete(ctx, f.member, uuid.New())

		if outsider == nil || unknown == nil {
			t.Errorf("errors = %v, %v, want both to fail", outsider, unknown)
		}
		if len(f.pub.events) != 0 {
			t.Errorf("published %+v, want nothing", f.pub.events)
		}
	})

	t.Run("outsider and unknown item are not found", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		if _, err := f.svc.Delete(ctx, f.outsider, it.ID); !errors.Is(err, ErrNotFound) {
			t.Errorf("outsider: error = %v, want %v", err, ErrNotFound)
		}
		if _, err := f.svc.Delete(ctx, f.member, uuid.New()); !errors.Is(err, ErrNotFound) {
			t.Errorf("unknown item: error = %v, want %v", err, ErrNotFound)
		}
		if f.repo.items[it.ID].Deleted() {
			t.Error("the outsider deleted the item")
		}
	})
}

// check checks the item through the service.
func (f fixture) check(t *testing.T, it Item) Item {
	t.Helper()
	checked, err := f.svc.Update(context.Background(), f.member, it.ID, Change{Checked: Some(true)}, f.clock(t, 1, "anna"))
	if err != nil {
		t.Fatalf("check: %v", err)
	}
	return checked
}

// idsOf returns the IDs of the items, sorted, to compare results that come
// in no particular order.
func idsOf(items []Item) []uuid.UUID {
	ids := make([]uuid.UUID, len(items))
	for i, it := range items {
		ids[i] = it.ID
	}
	slices.SortFunc(ids, func(a, b uuid.UUID) int { return strings.Compare(a.String(), b.String()) })
	return ids
}

func TestService_RemoveChecked(t *testing.T) {
	ctx := context.Background()

	t.Run("deletes the named items that are still checked, answers with all named tombstones and publishes the new ones", func(t *testing.T) {
		f := newFixture()
		milk := f.check(t, f.create(t))
		bread := f.check(t, f.create(t))
		open := f.check(t, f.create(t)) // named, but unchecked again
		if _, err := f.svc.Update(ctx, f.member, open.ID, Change{Checked: Some(false)}, f.clock(t, 2, "ben")); err != nil {
			t.Fatalf("uncheck: %v", err)
		}
		unnamed := f.check(t, f.create(t)) // checked, but not named
		gone := f.check(t, f.create(t))    // named, but deleted already
		goneTomb, err := f.svc.Delete(ctx, f.member, gone.ID)
		if err != nil {
			t.Fatal(err)
		}
		foreign := Item{ID: uuid.New(), ListID: f.otherID, Name: "Fremd", Checked: true}
		f.repo.items[foreign.ID] = foreign

		got, err := f.svc.RemoveChecked(ctx, f.member, f.listID,
			[]uuid.UUID{milk.ID, bread.ID, open.ID, gone.ID, foreign.ID, uuid.New()})
		if err != nil {
			t.Fatalf("RemoveChecked() error = %v", err)
		}

		// The answer also names gone: it is a tombstone of this list, too.
		if want := idsOf([]Item{milk, bread, gone}); !slices.Equal(idsOf(got), want) {
			t.Errorf("answered %v, want %v", idsOf(got), want)
		}
		var fresh []Item
		for _, it := range got {
			if !it.Deleted() {
				t.Errorf("%s = %+v, want a tombstone", it.Name, it)
			}
			if it.ID == gone.ID {
				if it.ServerSeq != goneTomb.ServerSeq {
					t.Errorf("gone = %+v, want its tombstone unchanged %+v", it, goneTomb)
				}
				continue
			}
			if it.ServerSeq <= goneTomb.ServerSeq {
				t.Errorf("%s = %+v, want a new serverSeq", it.Name, it)
			}
			fresh = append(fresh, it)
		}
		for _, kept := range []Item{open, unnamed, foreign} {
			if f.repo.items[kept.ID].Deleted() {
				t.Errorf("%s was deleted", kept.ID)
			}
		}
		// Event and activity only name what this call deleted.
		if len(f.pub.batches) != 1 || !slices.Equal(idsOf(f.pub.batches[0].tombstones), idsOf(fresh)) {
			t.Fatalf("published %+v, want one batch of %v", f.pub.batches, idsOf(fresh))
		}
		want := []publishedBatch{{fakeGroupID, f.listID, f.member, fresh}}
		if !reflect.DeepEqual(f.pub.batches, want) {
			t.Errorf("published %+v, want %+v", f.pub.batches, want)
		}
		if n := len(f.repo.activities); n == 0 || *f.repo.activities[n-1].Detail.Count != 2 {
			t.Errorf("activities = %+v, want the last one with count 2", f.repo.activities)
		}
	})

	// The outbox sends the request again if the first answer got lost (#338).
	t.Run("a retry answers the same tombstones and publishes nothing", func(t *testing.T) {
		f := newFixture()
		milk := f.check(t, f.create(t))
		bread := f.check(t, f.create(t))
		ids := []uuid.UUID{milk.ID, bread.ID}

		first, err := f.svc.RemoveChecked(ctx, f.member, f.listID, ids)
		if err != nil {
			t.Fatalf("first RemoveChecked() error = %v", err)
		}
		activities := len(f.repo.activities)
		f.pub.reset()

		again, err := f.svc.RemoveChecked(ctx, f.member, f.listID, ids)
		if err != nil {
			t.Fatalf("second RemoveChecked() error = %v", err)
		}
		sortByID := func(items []Item) []Item {
			out := slices.Clone(items)
			slices.SortFunc(out, func(a, b Item) int { return strings.Compare(a.ID.String(), b.ID.String()) })
			return out
		}
		if !reflect.DeepEqual(sortByID(again), sortByID(first)) {
			t.Errorf("second answer = %+v, want the first %+v", again, first)
		}
		if len(f.pub.calls) != 0 || len(f.repo.activities) != activities {
			t.Errorf("the retry published %v and wrote %d activities, want nothing", f.pub.calls, len(f.repo.activities)-activities)
		}
	})

	t.Run("nothing to delete publishes nothing", func(t *testing.T) {
		f := newFixture()
		open := f.create(t)

		for name, ids := range map[string][]uuid.UUID{"no IDs": {}, "nothing checked": {open.ID}} {
			got, err := f.svc.RemoveChecked(ctx, f.member, f.listID, ids)
			if err != nil || len(got) != 0 {
				t.Errorf("%s: RemoveChecked() = %+v, %v, want nothing", name, got, err)
			}
		}
		if len(f.pub.batches) != 0 {
			t.Errorf("published %+v, want nothing", f.pub.batches)
		}
	})

	t.Run("an outsider is not found and deletes nothing", func(t *testing.T) {
		f := newFixture()
		milk := f.check(t, f.create(t))

		// Even with too many IDs: access comes first.
		for _, ids := range [][]uuid.UUID{{milk.ID}, make([]uuid.UUID, MaxRemoveItems+1)} {
			if _, err := f.svc.RemoveChecked(ctx, f.outsider, f.listID, ids); !errors.Is(err, ErrNotFound) {
				t.Errorf("error = %v, want %v", err, ErrNotFound)
			}
		}
		if f.repo.items[milk.ID].Deleted() || len(f.pub.batches) != 0 {
			t.Errorf("the outsider deleted %+v and published %+v", f.repo.items[milk.ID], f.pub.batches)
		}
	})

	t.Run("more than MaxRemoveItems IDs are refused", func(t *testing.T) {
		f := newFixture()
		milk := f.check(t, f.create(t))
		ids := make([]uuid.UUID, MaxRemoveItems+1)
		ids[0] = milk.ID

		if _, err := f.svc.RemoveChecked(ctx, f.member, f.listID, ids); !errors.Is(err, ErrTooManyItems) {
			t.Errorf("error = %v, want %v", err, ErrTooManyItems)
		}
		if _, err := f.svc.RemoveChecked(ctx, f.member, f.listID, ids[:MaxRemoveItems]); err != nil {
			t.Errorf("exactly MaxRemoveItems: error = %v", err)
		}
	})

	t.Run("a repository failure is returned and publishes nothing", func(t *testing.T) {
		f := newFixture()
		milk := f.check(t, f.create(t))
		f.repo.fail = true

		if _, err := f.svc.RemoveChecked(ctx, f.member, f.listID, []uuid.UUID{milk.ID}); !errors.Is(err, errRepo) {
			t.Errorf("error = %v, want %v", err, errRepo)
		}
		if len(f.pub.batches) != 0 {
			t.Errorf("published %+v, want nothing", f.pub.batches)
		}
	})
}

func TestNewService_nilPublisher(t *testing.T) {
	f := newFixture()
	svc := NewService(f.repo, f.lists, nil)
	ctx := context.Background()
	id := uuid.New()

	if _, err := svc.Create(ctx, f.member, f.listID, NewItem{ID: id, Name: "Milch"}, f.clock(t, 0, "anna")); err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	if _, err := svc.Update(ctx, f.member, id, Change{Name: Some("Hafermilch")}, f.clock(t, 1, "anna")); err != nil {
		t.Fatalf("Update() error = %v", err)
	}
	if _, err := svc.Update(ctx, f.member, id, Change{Checked: Some(true)}, f.clock(t, 2, "anna")); err != nil {
		t.Fatalf("Update() error = %v", err)
	}
	if _, err := svc.RemoveChecked(ctx, f.member, f.listID, []uuid.UUID{id}); err != nil {
		t.Fatalf("RemoveChecked() error = %v", err)
	}
	if _, err := svc.Delete(ctx, f.member, id); err != nil {
		t.Fatalf("Delete() error = %v", err)
	}
}

func TestService_ListAndGet(t *testing.T) {
	ctx := context.Background()
	f := newFixture()
	kept := f.create(t)
	gone := f.create(t)
	if _, err := f.svc.Delete(ctx, f.member, gone.ID); err != nil {
		t.Fatal(err)
	}

	t.Run("list leaves out deleted items", func(t *testing.T) {
		items, err := f.svc.ListForList(ctx, f.member, f.listID)
		if err != nil || len(items) != 1 || items[0].ID != kept.ID {
			t.Errorf("ListForList() = %+v, %v, want only the kept item", items, err)
		}
	})

	t.Run("list for an outsider is not found", func(t *testing.T) {
		if _, err := f.svc.ListForList(ctx, f.outsider, f.listID); !errors.Is(err, ErrNotFound) {
			t.Errorf("error = %v, want %v", err, ErrNotFound)
		}
	})

	t.Run("get returns a deleted item, too", func(t *testing.T) {
		got, err := f.svc.Get(ctx, f.member, gone.ID)
		if err != nil || !got.Deleted() {
			t.Errorf("Get() = %+v, %v, want the tombstone", got, err)
		}
	})

	t.Run("get for an outsider is not found", func(t *testing.T) {
		if _, err := f.svc.Get(ctx, f.outsider, kept.ID); !errors.Is(err, ErrNotFound) {
			t.Errorf("error = %v, want %v", err, ErrNotFound)
		}
	})

	t.Run("repository failure is passed on", func(t *testing.T) {
		f.repo.fail = true
		defer func() { f.repo.fail = false }()
		if _, err := f.svc.ListForList(ctx, f.member, f.listID); !errors.Is(err, errRepo) {
			t.Errorf("ListForList() error = %v, want %v", err, errRepo)
		}
		if _, err := f.svc.Get(ctx, f.member, kept.ID); !errors.Is(err, errRepo) {
			t.Errorf("Get() error = %v, want %v", err, errRepo)
		}
	})
}

func TestService_ListForGroup(t *testing.T) {
	ctx := context.Background()

	// createIn stores an item through the service in the given list.
	createIn := func(t *testing.T, f fixture, listID uuid.UUID, name string) Item {
		t.Helper()
		it, err := f.svc.Create(ctx, f.member, listID, NewItem{ID: uuid.New(), Name: name}, f.clock(t, 0, "anna"))
		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		return it
	}
	itemIDs := func(items []Item) map[uuid.UUID]bool {
		out := map[uuid.UUID]bool{}
		for _, it := range items {
			out[it.ID] = true
		}
		return out
	}
	listIDs := func(g GroupItems) map[uuid.UUID]bool {
		out := map[uuid.UUID]bool{}
		for _, id := range g.ListIDs {
			out[id] = true
		}
		return out
	}

	t.Run("returns the items of every active list, without tombstones", func(t *testing.T) {
		f := newFixture()
		second, archived := uuid.New(), uuid.New()
		f.lists.access[second] = map[uuid.UUID]bool{f.member: true}
		f.lists.access[archived] = map[uuid.UUID]bool{f.member: true}
		milk := createIn(t, f, f.listID, "Milch")
		nails := createIn(t, f, second, "Nägel")
		createIn(t, f, archived, "Kerzen")
		gone := createIn(t, f, f.listID, "Mehl")
		if _, err := f.svc.Delete(ctx, f.member, gone.ID); err != nil {
			t.Fatal(err)
		}
		f.lists.archived[archived] = true

		got, err := f.svc.ListForGroup(ctx, f.member, fakeGroupID)

		if err != nil {
			t.Fatalf("ListForGroup() error = %v", err)
		}
		if items := itemIDs(got.Items); len(items) != 2 || !items[milk.ID] || !items[nails.ID] {
			t.Errorf("ListForGroup() items = %+v, want Milch and Nägel", got.Items)
		}
		if lists := listIDs(got); len(got.ListIDs) != 2 || !lists[f.listID] || !lists[second] {
			t.Errorf("ListForGroup() listIDs = %v, want the two active lists", got.ListIDs)
		}
	})

	t.Run("an active list without items is covered", func(t *testing.T) {
		f := newFixture()
		empty := uuid.New()
		f.lists.access[empty] = map[uuid.UUID]bool{f.member: true}
		milk := createIn(t, f, f.listID, "Milch")

		got, err := f.svc.ListForGroup(ctx, f.member, fakeGroupID)

		if err != nil {
			t.Fatalf("ListForGroup() error = %v", err)
		}
		if lists := listIDs(got); len(got.ListIDs) != 2 || !lists[f.listID] || !lists[empty] {
			t.Errorf("ListForGroup() listIDs = %v, want both lists", got.ListIDs)
		}
		if len(got.Items) != 1 || got.Items[0].ID != milk.ID {
			t.Errorf("ListForGroup() items = %+v, want Milch only", got.Items)
		}
	})

	t.Run("an archived list is not covered and its items are left out", func(t *testing.T) {
		f := newFixture()
		archived := uuid.New()
		f.lists.access[archived] = map[uuid.UUID]bool{f.member: true}
		createIn(t, f, archived, "Kerzen")
		f.lists.archived[archived] = true

		got, err := f.svc.ListForGroup(ctx, f.member, fakeGroupID)

		if err != nil {
			t.Fatalf("ListForGroup() error = %v", err)
		}
		if lists := listIDs(got); len(got.ListIDs) != 1 || !lists[f.listID] || lists[archived] {
			t.Errorf("ListForGroup() listIDs = %v, want only the active list", got.ListIDs)
		}
		if len(got.Items) != 0 {
			t.Errorf("ListForGroup() items = %+v, want none", got.Items)
		}
	})

	t.Run("a group without active lists covers nothing and has no items", func(t *testing.T) {
		f := newFixture()
		createIn(t, f, f.listID, "Milch")
		f.lists.archived[f.listID] = true

		got, err := f.svc.ListForGroup(ctx, f.member, fakeGroupID)

		if err != nil || len(got.ListIDs) != 0 || len(got.Items) != 0 {
			t.Errorf("ListForGroup() = %+v, %v, want no lists and no items", got, err)
		}
	})

	t.Run("a group without any list covers nothing and has no items", func(t *testing.T) {
		f := newFixture()
		newcomer := uuid.New()
		f.lists.members[newcomer] = true

		got, err := f.svc.ListForGroup(ctx, newcomer, fakeGroupID)

		if err != nil || len(got.ListIDs) != 0 || len(got.Items) != 0 {
			t.Errorf("ListForGroup() = %+v, %v, want no lists and no items", got, err)
		}
	})

	t.Run("a user outside the group gets not found", func(t *testing.T) {
		f := newFixture()

		if _, err := f.svc.ListForGroup(ctx, uuid.New(), fakeGroupID); !errors.Is(err, ErrGroupNotFound) {
			t.Errorf("error = %v, want %v", err, ErrGroupNotFound)
		}
	})

	t.Run("an unknown group is not found", func(t *testing.T) {
		f := newFixture()

		if _, err := f.svc.ListForGroup(ctx, f.member, uuid.New()); !errors.Is(err, ErrGroupNotFound) {
			t.Errorf("error = %v, want %v", err, ErrGroupNotFound)
		}
	})

	t.Run("repository failure is passed on", func(t *testing.T) {
		f := newFixture()
		f.repo.fail = true

		if _, err := f.svc.ListForGroup(ctx, f.member, fakeGroupID); !errors.Is(err, errRepo) {
			t.Errorf("ListForGroup() error = %v, want %v", err, errRepo)
		}
	})
}

func TestService_DeleteOldTombstones(t *testing.T) {
	ctx := context.Background()

	t.Run("removes tombstones older than the retention, nothing else", func(t *testing.T) {
		f := newFixture()
		live := f.create(t)
		old := f.create(t)
		recent := f.create(t)
		stamp := func(it Item, deletedAt time.Time) {
			it.DeletedAt = &deletedAt
			f.repo.items[it.ID] = it
		}
		stamp(old, serverNow.Add(-TombstoneRetention-time.Minute))
		stamp(recent, serverNow.Add(-TombstoneRetention+time.Minute))

		deleted, err := f.svc.DeleteOldTombstones(ctx)

		if err != nil || deleted != 1 {
			t.Fatalf("DeleteOldTombstones() = %d, %v, want 1", deleted, err)
		}
		if want := serverNow.Add(-TombstoneRetention); !f.repo.cutoff.Equal(want) {
			t.Errorf("cutoff = %v, want %v", f.repo.cutoff, want)
		}
		if _, ok := f.repo.items[old.ID]; ok {
			t.Error("the old tombstone is still there")
		}
		for name, it := range map[string]Item{"live item": live, "recent tombstone": recent} {
			if _, ok := f.repo.items[it.ID]; !ok {
				t.Errorf("the %s is gone", name)
			}
		}
	})

	t.Run("repository failure is passed on", func(t *testing.T) {
		f := newFixture()
		f.repo.fail = true

		if _, err := f.svc.DeleteOldTombstones(ctx); !errors.Is(err, errRepo) {
			t.Errorf("DeleteOldTombstones() error = %v, want %v", err, errRepo)
		}
	})
}

// moveFixture adds the lists a move needs to the fixture: a second active
// list and an archived one in the same household, and one of another
// household, all visible to the member.
type moveFixture struct {
	fixture
	secondID, archivedID, foreignID uuid.UUID
}

func newMoveFixture() moveFixture {
	f := moveFixture{
		fixture:    newFixture(),
		secondID:   uuid.New(),
		archivedID: uuid.New(),
		foreignID:  uuid.New(),
	}
	for _, id := range []uuid.UUID{f.secondID, f.archivedID, f.foreignID} {
		f.lists.access[id] = map[uuid.UUID]bool{f.member: true}
	}
	f.lists.archived[f.archivedID] = true
	f.lists.groups[f.foreignID] = uuid.New()
	// Every member sees all lists of the household, so one the member cannot
	// see is in another.
	f.lists.groups[f.otherID] = uuid.New()
	return f
}

// createItem is create without the event of the creation, so a test counts
// only the events of the move.
func (f moveFixture) createItem(t *testing.T) Item {
	t.Helper()
	it := f.create(t)
	f.pub.events = nil
	return it
}

func TestService_Move(t *testing.T) {
	ctx := context.Background()

	t.Run("a move changes the list, takes the clock and publishes once", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)
		clock := f.clock(t, 1, "ben")

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID)}, clock)

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if got.ListID != f.secondID || got.Clocks[FieldList] != clock || got.ServerSeq != it.ServerSeq+1 {
			t.Errorf("Update() = %+v, want the second list, its clock and the next server_seq", got)
		}
		if got.UpdatedBy == nil || *got.UpdatedBy != f.member || !got.UpdatedAt.Equal(serverNow) {
			t.Errorf("UpdatedBy, UpdatedAt = %v, %v; want the member and the server time", got.UpdatedBy, got.UpdatedAt)
		}
		// The other fields stay as they were.
		if got.Name != "Milch" || got.Clocks[FieldName] != f.clock(t, 0, "anna") {
			t.Errorf("other fields changed: %+v", got)
		}
		if len(f.pub.events) != 1 || f.pub.events[0].kind != "changed" ||
			f.pub.events[0].groupID != fakeGroupID || f.pub.events[0].item.ListID != f.secondID {
			t.Errorf("events = %+v, want one change with the new list for the group", f.pub.events)
		}
	})

	t.Run("a move may come with other fields", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)

		got, err := f.svc.Update(ctx, f.member, it.ID,
			Change{ListID: Some(f.secondID), Name: Some("Hafermilch"), Quantity: Some(ptr(3.0))}, f.clock(t, 1, "ben"))

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if got.ListID != f.secondID || got.Name != "Hafermilch" || *got.Quantity != 3 {
			t.Errorf("Update() = %+v, want move, name and quantity applied", got)
		}
	})

	t.Run("a target that does not exist for the member is LIST_NOT_FOUND", func(t *testing.T) {
		tests := []struct {
			name   string
			target func(moveFixture) uuid.UUID
		}{
			{"unknown list", func(moveFixture) uuid.UUID { return uuid.New() }},
			{"the zero UUID", func(moveFixture) uuid.UUID { return uuid.Nil }},
			{"a list the member cannot see", func(f moveFixture) uuid.UUID { return f.otherID }},
			{"a list of another household", func(f moveFixture) uuid.UUID { return f.foreignID }},
		}
		for _, tt := range tests {
			t.Run(tt.name, func(t *testing.T) {
				f := newMoveFixture()
				it := f.createItem(t)

				_, err := f.svc.Update(ctx, f.member, it.ID,
					Change{ListID: Some(tt.target(f)), Name: Some("Neu")}, f.clock(t, 1, "ben"))

				if !errors.Is(err, ErrListNotFound) {
					t.Errorf("error = %v, want ErrListNotFound", err)
				}
				if stored := f.repo.items[it.ID]; !reflect.DeepEqual(stored, it) {
					t.Errorf("stored item = %+v, want it untouched (also the name)", stored)
				}
				if len(f.pub.events) != 0 {
					t.Errorf("events = %+v, want none", f.pub.events)
				}
			})
		}
	})

	t.Run("an archived target is LIST_ARCHIVED and nothing of the request is applied", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)

		_, err := f.svc.Update(ctx, f.member, it.ID,
			Change{ListID: Some(f.archivedID), Name: Some("Neu")}, f.clock(t, 1, "ben"))

		if !errors.Is(err, ErrListArchived) {
			t.Errorf("error = %v, want ErrListArchived", err)
		}
		if stored := f.repo.items[it.ID]; !reflect.DeepEqual(stored, it) {
			t.Errorf("stored item = %+v, want it untouched", stored)
		}
		if len(f.pub.events) != 0 {
			t.Errorf("events = %+v, want none", f.pub.events)
		}
	})

	t.Run("a move out of an archived list into an active one works", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)
		f.lists.archived[f.listID] = true

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID)}, f.clock(t, 1, "ben"))

		if err != nil || got.ListID != f.secondID {
			t.Errorf("Update() = %+v, %v, want the item in the second list", got, err)
		}
	})

	t.Run("a move within the same list counts like any field, also in an archived list", func(t *testing.T) {
		for _, archived := range []bool{false, true} {
			f := newMoveFixture()
			it := f.createItem(t)
			f.lists.archived[f.listID] = archived
			clock := f.clock(t, 1, "ben")

			got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.listID)}, clock)

			if err != nil {
				t.Fatalf("archived=%v: Update() error = %v", archived, err)
			}
			if got.ListID != f.listID || got.Clocks[FieldList] != clock || got.ServerSeq != it.ServerSeq+1 {
				t.Errorf("archived=%v: Update() = %+v, want the clock stored and a new server_seq", archived, got)
			}
			if len(f.pub.events) != 1 {
				t.Errorf("archived=%v: events = %+v, want one", archived, f.pub.events)
			}
		}
	})

	t.Run("an outdated move is no error and not checked", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID)}, f.clock(t, 5, "anna")); err != nil {
			t.Fatal(err)
		}
		stored := f.repo.items[it.ID]
		f.pub.events = nil

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.archivedID)}, f.clock(t, 3, "ben"))

		if err != nil {
			t.Fatalf("Update() error = %v, want none for a move that loses", err)
		}
		if !reflect.DeepEqual(got, stored) || !reflect.DeepEqual(f.repo.items[it.ID], stored) {
			t.Errorf("Update() = %+v, want the item untouched", got)
		}
		if len(f.pub.events) != 0 {
			t.Errorf("events = %+v, want none", f.pub.events)
		}
	})

	t.Run("a move and a rename of different devices both stay, whatever the order", func(t *testing.T) {
		for _, moveFirst := range []bool{true, false} {
			f := newMoveFixture()
			it := f.createItem(t)
			move := func() error {
				_, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID)}, f.clock(t, 2, "anna"))
				return err
			}
			rename := func() error {
				_, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Hafermilch")}, f.clock(t, 1, "ben"))
				return err
			}
			first, second := move, rename
			if !moveFirst {
				first, second = rename, move
			}

			if err := first(); err != nil {
				t.Fatal(err)
			}
			if err := second(); err != nil {
				t.Fatal(err)
			}

			got := f.repo.items[it.ID]
			if got.ListID != f.secondID || got.Name != "Hafermilch" {
				t.Errorf("moveFirst=%v: item = list %v, name %q; want the second list and Hafermilch", moveFirst, got.ListID, got.Name)
			}
		}
	})

	t.Run("of two moves the newer clock wins, whatever the order", func(t *testing.T) {
		for _, newerFirst := range []bool{true, false} {
			f := newMoveFixture()
			it := f.createItem(t)
			newer := func() error {
				_, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID)}, f.clock(t, 2, "ben"))
				return err
			}
			older := func() error {
				_, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.listID)}, f.clock(t, 1, "anna"))
				return err
			}
			first, second := newer, older
			if !newerFirst {
				first, second = older, newer
			}

			if err := first(); err != nil {
				t.Fatal(err)
			}
			if err := second(); err != nil {
				t.Fatal(err)
			}

			if got := f.repo.items[it.ID].ListID; got != f.secondID {
				t.Errorf("newerFirst=%v: list = %v, want the newer move's target", newerFirst, got)
			}
		}
	})

	t.Run("a deleted item stays deleted and its move is no error", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)
		if _, err := f.svc.Delete(ctx, f.member, it.ID); err != nil {
			t.Fatal(err)
		}

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.archivedID)}, f.clock(t, 1, "ben"))

		if err != nil || !got.Deleted() || got.ListID != f.listID {
			t.Errorf("Update() = %+v, %v, want the tombstone in its list and no error", got, err)
		}
	})

	t.Run("a move keeps the checked state", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)
		checked, err := f.svc.Update(ctx, f.member, it.ID, Change{Checked: Some(true)}, f.clock(t, 1, "anna"))
		if err != nil {
			t.Fatal(err)
		}

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID)}, f.clock(t, 2, "ben"))

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if got.ListID != f.secondID || !got.Checked || got.CheckedBy == nil || checked.CheckedBy == nil ||
			*got.CheckedBy != *checked.CheckedBy || got.CheckedAt == nil || !got.CheckedAt.Equal(*checked.CheckedAt) {
			t.Errorf("Update() = %+v, want it moved and still checked as before", got)
		}
	})

	t.Run("an outsider is not found, whatever the target", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)
		f.lists.access[f.secondID][f.outsider] = true

		_, err := f.svc.Update(ctx, f.outsider, it.ID, Change{ListID: Some(f.secondID)}, f.clock(t, 1, "ben"))

		if !errors.Is(err, ErrNotFound) {
			t.Errorf("error = %v, want ErrNotFound", err)
		}
	})

	t.Run("a failing lookup of the target is an error of its own", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)
		f.repo.failListArchived = true

		_, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID)}, f.clock(t, 1, "ben"))

		if err == nil || errors.Is(err, ErrListNotFound) || errors.Is(err, ErrListArchived) {
			t.Errorf("error = %v, want a plain failure", err)
		}
	})
}

// TestService_CreateAfterMove covers a create that is sent again after
// someone moved the item: the retry must not look like a stolen ID.
func TestService_CreateAfterMove(t *testing.T) {
	ctx := context.Background()

	t.Run("a repeated create of a moved item returns the stored item", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)
		moved, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID)}, f.clock(t, 1, "ben"))
		if err != nil {
			t.Fatal(err)
		}
		f.pub.events = nil

		again, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: it.ID, Name: "Etwas anderes"}, f.clock(t, 5, "anna"))

		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		if !reflect.DeepEqual(again, moved) || len(f.repo.items) != 1 {
			t.Errorf("Create() again = %+v, want the moved item, %d items", again, len(f.repo.items))
		}
		if len(f.pub.events) != 0 {
			t.Errorf("published %+v, want nothing", f.pub.events)
		}
	})

	t.Run("an ID that lives elsewhere is still taken", func(t *testing.T) {
		tests := []struct {
			name string
			item func(f moveFixture) Item
		}{
			{"a list of another household", func(f moveFixture) Item {
				return Item{ID: uuid.New(), ListID: f.foreignID, Name: "Fremd"}
			}},
			{"a list the member cannot see", func(f moveFixture) Item {
				return Item{ID: uuid.New(), ListID: f.otherID, Name: "Fremd"}
			}},
			{"a deleted item of another list", func(f moveFixture) Item {
				deletedAt := at
				return Item{ID: uuid.New(), ListID: f.secondID, Name: "Weg", DeletedAt: &deletedAt}
			}},
		}
		for _, tt := range tests {
			t.Run(tt.name, func(t *testing.T) {
				f := newMoveFixture()
				existing := tt.item(f)
				f.repo.items[existing.ID] = existing

				_, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: existing.ID, Name: "Mehl"}, f.clock(t, 0, "anna"))

				if !errors.Is(err, ErrIDTaken) {
					t.Errorf("error = %v, want %v", err, ErrIDTaken)
				}
			})
		}
	})
}

func TestService_History(t *testing.T) {
	ctx := context.Background()

	t.Run("Create records history and retries do not double-count", func(t *testing.T) {
		f := newMoveFixture()
		qty := 2.0
		unit := UnitLiter
		id := uuid.New()

		_, err := f.svc.Create(ctx, f.member, f.listID, NewItem{
			ID:       id,
			Name:     "  Hafermilch  ",
			Quantity: &qty,
			Unit:     &unit,
		}, f.clock(t, 0, "anna"))
		if err != nil {
			t.Fatalf("first Create() error = %v", err)
		}
		if len(f.repo.historyRecords) != 1 {
			t.Fatalf("len(historyRecords) = %d, want 1", len(f.repo.historyRecords))
		}
		rec := f.repo.historyRecords[0]
		if rec.GroupID != fakeGroupID || rec.Name != "Hafermilch" || rec.Quantity == nil || *rec.Quantity != 2 || rec.Unit == nil || *rec.Unit != "l" || !rec.UsedAt.Equal(f.svc.now()) {
			t.Errorf("history record = %+v", rec)
		}

		// Retry with the same ID returns the existing item without writing history again.
		_, err = f.svc.Create(ctx, f.member, f.listID, NewItem{
			ID:       id,
			Name:     "Hafermilch",
			Quantity: &qty,
			Unit:     &unit,
		}, f.clock(t, 1, "anna"))
		if err != nil {
			t.Fatalf("retry Create() error = %v", err)
		}
		if len(f.repo.historyRecords) != 1 {
			t.Errorf("len(historyRecords) after retry = %d, want 1", len(f.repo.historyRecords))
		}
	})

	t.Run("Create with nil quantity records nil quantity and unit", func(t *testing.T) {
		f := newMoveFixture()
		_, err := f.svc.Create(ctx, f.member, f.listID, NewItem{
			ID:   uuid.New(),
			Name: "Brot",
		}, f.clock(t, 0, "anna"))
		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}
		if len(f.repo.historyRecords) != 1 {
			t.Fatalf("len(historyRecords) = %d, want 1", len(f.repo.historyRecords))
		}
		rec := f.repo.historyRecords[0]
		if rec.Quantity != nil || rec.Unit != nil {
			t.Errorf("history record quantity/unit = (%v, %v), want (nil, nil)", rec.Quantity, rec.Unit)
		}
	})

	t.Run("Update syncs history quantity only when quantity or unit wins", func(t *testing.T) {
		f := newMoveFixture()
		qty1 := 1.0
		unit1 := UnitKilogram
		it, err := f.svc.Create(ctx, f.member, f.listID, NewItem{
			ID:       uuid.New(),
			Name:     "Mehl",
			Quantity: &qty1,
			Unit:     &unit1,
		}, f.clock(t, 2, "anna"))
		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}

		// Editing only the note does not touch history quantity.
		note := "Typ 405"
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Note: Some(&note)}, f.clock(t, 3, "anna")); err != nil {
			t.Fatalf("Update(note) error = %v", err)
		}
		if len(f.repo.historyUpdates) != 0 {
			t.Fatalf("len(historyUpdates) after note edit = %d, want 0", len(f.repo.historyUpdates))
		}

		// Stale quantity edit loses LWW merge and does not touch history.
		staleQty := 5.0
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Quantity: Some(&staleQty)}, f.clock(t, 1, "ben")); err != nil {
			t.Fatalf("Update(stale qty) error = %v", err)
		}
		if len(f.repo.historyUpdates) != 0 {
			t.Fatalf("len(historyUpdates) after stale qty edit = %d, want 0", len(f.repo.historyUpdates))
		}

		// Winning quantity edit syncs history with post-merge name, quantity and unit.
		qty2 := 2.5
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Quantity: Some(&qty2)}, f.clock(t, 4, "anna")); err != nil {
			t.Fatalf("Update(qty) error = %v", err)
		}
		if len(f.repo.historyUpdates) != 1 {
			t.Fatalf("len(historyUpdates) = %d, want 1", len(f.repo.historyUpdates))
		}
		upd := f.repo.historyUpdates[0]
		if upd.GroupID != fakeGroupID || upd.Name != "Mehl" || upd.Quantity == nil || *upd.Quantity != 2.5 || upd.Unit == nil || *upd.Unit != "kg" {
			t.Errorf("history update = %+v", upd)
		}

		// Winning unit edit also syncs history.
		unit2 := UnitGram
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Unit: Some(&unit2)}, f.clock(t, 5, "anna")); err != nil {
			t.Fatalf("Update(unit) error = %v", err)
		}
		if len(f.repo.historyUpdates) != 2 {
			t.Fatalf("len(historyUpdates) = %d, want 2", len(f.repo.historyUpdates))
		}
		upd2 := f.repo.historyUpdates[1]
		if upd2.Unit == nil || *upd2.Unit != "g" || upd2.Quantity == nil || *upd2.Quantity != 2.5 {
			t.Errorf("second history update = %+v", upd2)
		}

		// Clearing quantity does not clear the remembered quantity in history.
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Quantity: Some[*float64](nil)}, f.clock(t, 6, "anna")); err != nil {
			t.Fatalf("Update(clear qty) error = %v", err)
		}
		if len(f.repo.historyUpdates) != 2 {
			t.Fatalf("len(historyUpdates) after clearing quantity = %d, want 2", len(f.repo.historyUpdates))
		}

		// Changing unit while quantity is nil does not touch history either.
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Unit: Some(&unit1)}, f.clock(t, 7, "anna")); err != nil {
			t.Fatalf("Update(unit with nil qty) error = %v", err)
		}
		if len(f.repo.historyUpdates) != 2 {
			t.Fatalf("len(historyUpdates) after unit edit with nil qty = %d, want 2", len(f.repo.historyUpdates))
		}
	})

	t.Run("failure in RecordHistory or UpdateHistoryQuantity fails and publishes nothing", func(t *testing.T) {
		f := newMoveFixture()
		f.repo.failHistory = true
		_, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: uuid.New(), Name: "Butter"}, f.clock(t, 0, "anna"))
		if !errors.Is(err, errRepo) {
			t.Fatalf("Create() error = %v, want %v", err, errRepo)
		}
		if len(f.pub.events) != 0 {
			t.Errorf("published %+v on failed Create, want nothing", f.pub.events)
		}

		f.repo.failHistory = false
		it := f.createItem(t)
		f.pub.reset()
		f.repo.failHistory = true
		qty := 3.0
		_, err = f.svc.Update(ctx, f.member, it.ID, Change{Quantity: Some(&qty)}, f.clock(t, 1, "anna"))
		if !errors.Is(err, errRepo) {
			t.Fatalf("Update() error = %v, want %v", err, errRepo)
		}
		if len(f.pub.events) != 0 {
			t.Errorf("published %+v on failed Update, want nothing", f.pub.events)
		}
	})

	t.Run("Update records a winning rename without counting and ignores losing or other edits", func(t *testing.T) {
		f := newMoveFixture()
		qty := 1.0
		unit := UnitKilogram
		it, err := f.svc.Create(ctx, f.member, f.listID, NewItem{
			ID: uuid.New(), Name: "Mehl", Quantity: &qty, Unit: &unit,
		}, f.clock(t, 2, "anna"))
		if err != nil {
			t.Fatalf("Create() error = %v", err)
		}

		// Note and quantity edits are no rename.
		note := "Typ 405"
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Note: Some(&note)}, f.clock(t, 3, "anna")); err != nil {
			t.Fatalf("Update(note) error = %v", err)
		}
		qty2 := 2.0
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Quantity: Some(&qty2)}, f.clock(t, 4, "anna")); err != nil {
			t.Fatalf("Update(qty) error = %v", err)
		}
		if len(f.repo.historyRenames) != 0 {
			t.Fatalf("len(historyRenames) = %d, want 0", len(f.repo.historyRenames))
		}

		// A stale rename loses the merge and writes nothing.
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Weizenmehl")}, f.clock(t, 1, "ben")); err != nil {
			t.Fatalf("Update(stale name) error = %v", err)
		}
		if len(f.repo.historyRenames) != 0 {
			t.Fatalf("len(historyRenames) after stale rename = %d, want 0", len(f.repo.historyRenames))
		}

		// A winning rename records the post-merge values once.
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Dinkelmehl")}, f.clock(t, 5, "anna")); err != nil {
			t.Fatalf("Update(name) error = %v", err)
		}
		if len(f.repo.historyRenames) != 1 {
			t.Fatalf("len(historyRenames) = %d, want 1", len(f.repo.historyRenames))
		}
		rec := f.repo.historyRenames[0]
		if rec.GroupID != fakeGroupID || rec.Name != "Dinkelmehl" || rec.Quantity == nil || *rec.Quantity != 2 || rec.Unit == nil || *rec.Unit != "kg" || !rec.UsedAt.Equal(f.svc.now()) {
			t.Errorf("rename record = %+v", rec)
		}
		if len(f.repo.historyRecords) != 1 {
			t.Errorf("len(historyRecords) = %d, want 1 (only the Create)", len(f.repo.historyRecords))
		}
		if len(f.repo.historyUpdates) != 1 {
			t.Errorf("len(historyUpdates) = %d, want 1 (only the quantity edit)", len(f.repo.historyUpdates))
		}
	})

	t.Run("Update with name and quantity renames first, then syncs quantity under the new name", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)
		qty := 4.0
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Hafermilch"), Quantity: Some(&qty)}, f.clock(t, 9, "anna")); err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if len(f.repo.historyRenames) != 1 || f.repo.historyRenames[0].Name != "Hafermilch" {
			t.Fatalf("historyRenames = %+v", f.repo.historyRenames)
		}
		if len(f.repo.historyUpdates) != 1 || f.repo.historyUpdates[0].Name != "Hafermilch" || f.repo.historyUpdates[0].Quantity == nil || *f.repo.historyUpdates[0].Quantity != 4 {
			t.Fatalf("historyUpdates = %+v", f.repo.historyUpdates)
		}
	})

	t.Run("failure in RecordHistoryRename fails and publishes nothing", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)
		f.repo.failHistory = true
		_, err := f.svc.Update(ctx, f.member, it.ID, Change{Name: Some("Neu")}, f.clock(t, 1, "anna"))
		if !errors.Is(err, errRepo) {
			t.Fatalf("Update() error = %v, want %v", err, errRepo)
		}
		if len(f.pub.events) != 0 {
			t.Errorf("published %+v on failed rename, want nothing", f.pub.events)
		}
	})
}

// createKeyed creates an item with the given sort key in the list, or appended
// by the server if key is "".
func (f fixture) createKeyed(t *testing.T, listID uuid.UUID, name, key string) Item {
	t.Helper()
	n := NewItem{ID: uuid.New(), Name: name}
	if key != "" {
		n.SortKey = Some(key)
	}
	it, err := f.svc.Create(context.Background(), f.member, listID, n, f.clock(t, 0, "anna"))
	if err != nil {
		t.Fatalf("Create(%q) error = %v", name, err)
	}
	return it
}

func TestService_SortKey(t *testing.T) {
	ctx := context.Background()

	t.Run("create with a key keeps it", func(t *testing.T) {
		f := newFixture()
		it := f.createKeyed(t, f.listID, "Milch", "a0V")
		if it.SortKey != "a0V" || f.repo.items[it.ID].SortKey != "a0V" {
			t.Errorf("SortKey = %q, want a0V", it.SortKey)
		}
	})

	t.Run("create without a key starts an empty list at a0", func(t *testing.T) {
		f := newFixture()
		if it := f.createKeyed(t, f.listID, "Milch", ""); it.SortKey != "a0" {
			t.Errorf("SortKey = %q, want a0", it.SortKey)
		}
	})

	t.Run("create without a key appends after the largest key, checked items included", func(t *testing.T) {
		f := newFixture()
		f.createKeyed(t, f.listID, "Brot", "a5")
		last := f.check(t, f.createKeyed(t, f.listID, "Eier", "b00"))
		// A tombstone with a larger key does not count.
		gone := f.createKeyed(t, f.listID, "Käse", "c000")
		if _, err := f.svc.Delete(ctx, f.member, gone.ID); err != nil {
			t.Fatal(err)
		}

		it := f.createKeyed(t, f.listID, "Milch", "")

		if !last.Checked || it.SortKey != "b01" {
			t.Errorf("SortKey = %q, want b01 (after the checked b00, ignoring the deleted c000)", it.SortKey)
		}
	})

	t.Run("a reorder alone writes no activity but publishes the item", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		f.repo.activities = nil
		f.pub.reset()

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{SortKey: Some("Zz")}, f.clock(t, 1, "ben"))

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if got.SortKey != "Zz" || got.Clocks[FieldSortKey] != f.clock(t, 1, "ben") {
			t.Errorf("Update() = %+v, want key Zz with the new clock", got)
		}
		if got.UpdatedBy == nil || *got.UpdatedBy != f.member || !got.UpdatedAt.Equal(serverNow) {
			t.Errorf("UpdatedBy, UpdatedAt = %v, %v; want the member and the server time", got.UpdatedBy, got.UpdatedAt)
		}
		if len(f.repo.activities) != 0 || len(f.pub.activities) != 0 {
			t.Errorf("activities = %+v, published %+v; want none", f.repo.activities, f.pub.activities)
		}
		if len(f.pub.events) != 1 || f.pub.events[0].kind != "changed" || f.pub.events[0].item.SortKey != "Zz" {
			t.Errorf("events = %+v, want one change with the new key", f.pub.events)
		}
	})

	t.Run("of two reorders of the same item the newer clock wins, whatever the order", func(t *testing.T) {
		for _, newerFirst := range []bool{true, false} {
			f := newFixture()
			it := f.create(t)
			newer := func() error {
				_, err := f.svc.Update(ctx, f.member, it.ID, Change{SortKey: Some("b00")}, f.clock(t, 2, "ben"))
				return err
			}
			older := func() error {
				_, err := f.svc.Update(ctx, f.member, it.ID, Change{SortKey: Some("Zz")}, f.clock(t, 1, "anna"))
				return err
			}
			first, second := newer, older
			if !newerFirst {
				first, second = older, newer
			}
			if err := first(); err != nil {
				t.Fatal(err)
			}
			if err := second(); err != nil {
				t.Fatal(err)
			}
			if got := f.repo.items[it.ID]; got.SortKey != "b00" || got.Clocks[FieldSortKey] != f.clock(t, 2, "ben") {
				t.Errorf("newerFirst=%v: key = %q, clock %q; want the newer reorder", newerFirst, got.SortKey, got.Clocks[FieldSortKey])
			}
		}
	})

	t.Run("two neighbours with the same key are both stored", func(t *testing.T) {
		f := newFixture()
		a := f.create(t)
		b := f.create(t)

		for _, id := range []uuid.UUID{a.ID, b.ID} {
			if _, err := f.svc.Update(ctx, f.member, id, Change{SortKey: Some("a0V")}, f.clock(t, 1, "ben")); err != nil {
				t.Fatal(err)
			}
		}

		if f.repo.items[a.ID].SortKey != "a0V" || f.repo.items[b.ID].SortKey != "a0V" {
			t.Errorf("keys = %q, %q; want both a0V", f.repo.items[a.ID].SortKey, f.repo.items[b.ID].SortKey)
		}
	})

	t.Run("a reorder and a check of different devices both stay", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)

		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{SortKey: Some("Zz")}, f.clock(t, 2, "anna")); err != nil {
			t.Fatal(err)
		}
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{Checked: Some(true)}, f.clock(t, 1, "ben")); err != nil {
			t.Fatal(err)
		}

		if got := f.repo.items[it.ID]; got.SortKey != "Zz" || !got.Checked {
			t.Errorf("item = key %q, checked %v; want Zz and checked", got.SortKey, got.Checked)
		}
	})

	t.Run("checking keeps the key", func(t *testing.T) {
		f := newFixture()
		f.create(t)
		it := f.create(t)
		got := f.check(t, it)
		if got.SortKey != it.SortKey {
			t.Errorf("SortKey after checking = %q, want %q", got.SortKey, it.SortKey)
		}
	})

	t.Run("a deleted item ignores a reorder", func(t *testing.T) {
		f := newFixture()
		it := f.create(t)
		if _, err := f.svc.Delete(ctx, f.member, it.ID); err != nil {
			t.Fatal(err)
		}

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{SortKey: Some("Zz")}, f.clock(t, 1, "ben"))

		if err != nil || !got.Deleted() || got.SortKey != it.SortKey {
			t.Errorf("Update() = %+v, %v; want the tombstone with its old key and no error", got, err)
		}
	})
}

func TestService_MoveSortKey(t *testing.T) {
	ctx := context.Background()

	t.Run("a move with a key takes it", func(t *testing.T) {
		f := newMoveFixture()
		f.createKeyed(t, f.secondID, "Brot", "a5")
		it := f.createItem(t)
		clock := f.clock(t, 1, "ben")

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID), SortKey: Some("a2")}, clock)

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if got.ListID != f.secondID || got.SortKey != "a2" || got.Clocks[FieldSortKey] != clock {
			t.Errorf("Update() = %+v, want the second list with key a2 and the clock", got)
		}
	})

	t.Run("a move without a key appends to the target list", func(t *testing.T) {
		f := newMoveFixture()
		f.createKeyed(t, f.secondID, "Brot", "a5")
		f.check(t, f.createKeyed(t, f.secondID, "Eier", "a7"))
		it := f.createItem(t)
		clock := f.clock(t, 1, "ben")

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID)}, clock)

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if got.ListID != f.secondID || got.SortKey != "a8" || got.Clocks[FieldSortKey] != clock {
			t.Errorf("Update() = list %v, key %q, clock %q; want the second list, a8 and the move's clock",
				got.ListID, got.SortKey, got.Clocks[FieldSortKey])
		}
		if len(f.pub.events) != 1 || f.pub.events[0].item.SortKey != "a8" {
			t.Errorf("events = %+v, want one change with the new key", f.pub.events)
		}
	})

	t.Run("a move into an empty list starts at a0", func(t *testing.T) {
		f := newMoveFixture()
		f.createItem(t)
		it := f.createItem(t)
		if it.SortKey != "a1" {
			t.Fatalf("SortKey = %q, want a1", it.SortKey)
		}

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID)}, f.clock(t, 1, "ben"))

		if err != nil || got.SortKey != "a0" {
			t.Errorf("Update() = key %q, %v; want a0", got.SortKey, err)
		}
	})

	t.Run("a lost move gives no key", func(t *testing.T) {
		f := newMoveFixture()
		f.createKeyed(t, f.secondID, "Brot", "a5")
		it := f.createItem(t)
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.listID)}, f.clock(t, 5, "anna")); err != nil {
			t.Fatal(err)
		}
		stored := f.repo.items[it.ID]

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID)}, f.clock(t, 3, "ben"))

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if !reflect.DeepEqual(got, stored) {
			t.Errorf("Update() = %+v, want the item untouched", got)
		}
	})

	t.Run("a move within the same list gives no key", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)
		f.createItem(t)

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.listID)}, f.clock(t, 1, "ben"))

		if err != nil || got.SortKey != it.SortKey {
			t.Errorf("Update() = key %q, %v; want %q", got.SortKey, err, it.SortKey)
		}
		if _, ok := got.Clocks[FieldSortKey]; !ok || got.Clocks[FieldSortKey] != it.Clocks[FieldSortKey] {
			t.Errorf("sortKey clock = %q, want the one of the creation", got.Clocks[FieldSortKey])
		}
	})

	t.Run("a winning move keeps a key with a newer clock", func(t *testing.T) {
		f := newMoveFixture()
		f.createKeyed(t, f.secondID, "Brot", "a5")
		it := f.createItem(t)
		reorder := f.clock(t, 5, "anna")
		if _, err := f.svc.Update(ctx, f.member, it.ID, Change{SortKey: Some("Zz")}, reorder); err != nil {
			t.Fatal(err)
		}

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID)}, f.clock(t, 3, "ben"))

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if got.ListID != f.secondID || got.SortKey != "Zz" || got.Clocks[FieldSortKey] != reorder {
			t.Errorf("Update() = list %v, key %q, clock %q; want the second list and the newer reorder kept",
				got.ListID, got.SortKey, got.Clocks[FieldSortKey])
		}
	})

	t.Run("a move without a key into an archived list stores nothing", func(t *testing.T) {
		f := newMoveFixture()
		it := f.createItem(t)

		_, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.archivedID)}, f.clock(t, 1, "ben"))

		if !errors.Is(err, ErrListArchived) || !reflect.DeepEqual(f.repo.items[it.ID], it) {
			t.Errorf("Update() error = %v, item %+v; want ErrListArchived and the item untouched", err, f.repo.items[it.ID])
		}
	})
}

// putKeyed stores an item with the given key directly in the fake repository,
// past the validation of the service: keys a client could not send (written
// before the limit, or by a bug) must not break appending with a 500.
func (f fixture) putKeyed(listID uuid.UUID, key string) Item {
	it := Item{ID: uuid.New(), ListID: listID, Name: "Ende", SortKey: key, Clocks: Clocks{}}
	f.repo.items[it.ID] = it
	return it
}

func TestService_ListOrderFull(t *testing.T) {
	ctx := context.Background()
	lastKeys := []struct {
		name string
		key  string
	}{
		// The next integer, e00000, is outside the accepted range.
		{"last key at the largest accepted integer", "dzzzz"},
		// Only the fraction could grow, and it is at the length limit.
		{"last key at the length limit", strings.Repeat("z", 128)},
	}

	for _, tt := range lastKeys {
		t.Run("create without a key: "+tt.name, func(t *testing.T) {
			f := newFixture()
			f.putKeyed(f.listID, tt.key)
			before := len(f.repo.items)

			_, err := f.svc.Create(ctx, f.member, f.listID, NewItem{ID: uuid.New(), Name: "Milch"}, f.clock(t, 0, "anna"))

			if !errors.Is(err, ErrListOrderFull) {
				t.Errorf("Create() error = %v, want %v", err, ErrListOrderFull)
			}
			if len(f.repo.items) != before || len(f.pub.events) != 0 || len(f.repo.activities) != 0 {
				t.Errorf("stored %d items (want %d), events %v, activities %v; want nothing", len(f.repo.items), before, f.pub.events, f.repo.activities)
			}
		})

		t.Run("move without a key: "+tt.name, func(t *testing.T) {
			f := newMoveFixture()
			f.putKeyed(f.secondID, tt.key)
			it := f.createItem(t)

			_, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID)}, f.clock(t, 1, "ben"))

			if !errors.Is(err, ErrListOrderFull) || !reflect.DeepEqual(f.repo.items[it.ID], it) || len(f.pub.events) != 0 {
				t.Errorf("Update() error = %v, item %+v, events %v; want %v and nothing stored", err, f.repo.items[it.ID], f.pub.events, ErrListOrderFull)
			}
		})
	}

	t.Run("a key of the client still gets in", func(t *testing.T) {
		f := newMoveFixture()
		f.putKeyed(f.secondID, "dzzzz")
		it := f.createItem(t)

		created, err := f.svc.Create(ctx, f.member, f.secondID, NewItem{ID: uuid.New(), Name: "Brot", SortKey: Some("a0")}, f.clock(t, 0, "anna"))
		if err != nil || created.SortKey != "a0" {
			t.Errorf("Create() = %q, %v; want a0", created.SortKey, err)
		}
		moved, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID), SortKey: Some("a1")}, f.clock(t, 1, "ben"))
		if err != nil || moved.ListID != f.secondID || moved.SortKey != "a1" {
			t.Errorf("Update() = list %v, key %q, %v; want the second list and a1", moved.ListID, moved.SortKey, err)
		}
	})
}

func TestService_MoveKeyWithLostMove(t *testing.T) {
	ctx := context.Background()

	// lateMoved is an item whose listId clock (minute 3) is newer than any
	// sortKey clock, as after a move before sorting existed: a change at
	// minute 2 loses listId but would win sortKey on its own.
	lateMoved := func(t *testing.T, f moveFixture, listID uuid.UUID) Item {
		t.Helper()
		it := f.putKeyed(listID, "a5")
		it.Clocks = Clocks{FieldList: f.clock(t, 3, "anna")}
		f.repo.items[it.ID] = it
		return it
	}

	t.Run("the key of a lost move to another list is dropped", func(t *testing.T) {
		f := newMoveFixture()
		it := lateMoved(t, f, f.listID)

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID), SortKey: Some("Zz")}, f.clock(t, 2, "ben"))

		if err != nil {
			t.Fatalf("Update() error = %v", err)
		}
		if !reflect.DeepEqual(got, it) || !reflect.DeepEqual(f.repo.items[it.ID], it) || len(f.pub.events) != 0 {
			t.Errorf("Update() = %+v, events %v; want the item untouched and nothing published", got, f.pub.events)
		}
	})

	t.Run("other fields of a lost move still apply", func(t *testing.T) {
		f := newMoveFixture()
		it := lateMoved(t, f, f.listID)

		got, err := f.svc.Update(ctx, f.member, it.ID,
			Change{ListID: Some(f.secondID), SortKey: Some("Zz"), Name: Some("Hafermilch")}, f.clock(t, 2, "ben"))

		if err != nil || got.ListID != f.listID || got.SortKey != "a5" || got.Name != "Hafermilch" {
			t.Errorf("Update() = list %v, key %q, name %q, %v; want the old list and key, the new name", got.ListID, got.SortKey, got.Name, err)
		}
		if _, ok := got.Clocks[FieldSortKey]; ok {
			t.Errorf("sortKey clock = %q, want none", got.Clocks[FieldSortKey])
		}
	})

	t.Run("a lost move to the list the item is in keeps its key", func(t *testing.T) {
		f := newMoveFixture()
		it := lateMoved(t, f, f.secondID)
		clock := f.clock(t, 2, "ben")

		got, err := f.svc.Update(ctx, f.member, it.ID, Change{ListID: Some(f.secondID), SortKey: Some("Zz")}, clock)

		if err != nil || got.ListID != f.secondID || got.SortKey != "Zz" || got.Clocks[FieldSortKey] != clock {
			t.Errorf("Update() = list %v, key %q, clock %q, %v; want the key with its clock", got.ListID, got.SortKey, got.Clocks[FieldSortKey], err)
		}
	})
}
