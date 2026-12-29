package item

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"tuolino/internal/activity"
	"tuolino/internal/fracindex"
	"tuolino/internal/list"
	"tuolino/internal/suggestion"
)

// ListAccess is the door to the lists: it returns a list, or the lists of a
// group, if the user may see them, and list.ErrNotFound otherwise (also for
// a user outside the group). *list.Service satisfies it. Items use it so the
// membership rules live in one place.
//
// It reads on database connections of its own, so nothing inside InTx may
// call it (docs/conventions.md); a transaction asks its Repository instead.
type ListAccess interface {
	Get(ctx context.Context, actor, listID uuid.UUID) (list.List, error)
	ListForGroup(ctx context.Context, actor, groupID uuid.UUID, includeArchived bool) ([]list.List, error)
}

// Publisher tells the members of a group about an item change once it is
// committed. It is best effort: it must not block and has no error to return,
// because the change is stored either way. ctx is the request's and may be
// cancelled at any moment, so an implementation must not depend on it staying
// alive (use context.WithoutCancel for work that outlives the request).
type Publisher interface {
	// ItemChanged gets the item as stored after a create or an update.
	ItemChanged(ctx context.Context, groupID, actor uuid.UUID, it Item)
	// ItemsChanged gets several items that were created or changed at once;
	// never an empty slice.
	ItemsChanged(ctx context.Context, groupID, actor uuid.UUID, items []Item)
	// ItemDeleted gets the tombstone: ID, ListID and the ServerSeq of the
	// deletion are what matters.
	ItemDeleted(ctx context.Context, groupID, actor uuid.UUID, it Item)
	// ItemsDeleted gets the tombstones of several items of one list that
	// were deleted at once; never an empty slice.
	ItemsDeleted(ctx context.Context, groupID, listID, actor uuid.UUID, tombstones []Item)
	// ActivityCreated gets an activity entry recorded for an item change,
	// published right after the corresponding item event.
	ActivityCreated(ctx context.Context, entry activity.Entry)
}

// noPublisher is the Publisher for callers without live connections (the
// seed command, tests). It does nothing.
type noPublisher struct{}

func (noPublisher) ItemChanged(context.Context, uuid.UUID, uuid.UUID, Item)               {}
func (noPublisher) ItemsChanged(context.Context, uuid.UUID, uuid.UUID, []Item)            {}
func (noPublisher) ItemDeleted(context.Context, uuid.UUID, uuid.UUID, Item)               {}
func (noPublisher) ItemsDeleted(context.Context, uuid.UUID, uuid.UUID, uuid.UUID, []Item) {}
func (noPublisher) ActivityCreated(context.Context, activity.Entry)                       {}

// Service holds the rules for items. Every method takes the acting user
// (actor) and checks what they may do, so a handler cannot forget it.
//
// Every member may create, change, check and delete items, also in an
// archived list: an offline device may still have changes from before the
// list was archived (docs/sync.md).
//
// The methods take the clock of the change from the caller: the one of the
// device that made it, or one the server issued for a request without a
// clock (docs/sync.md).
type Service struct {
	repo  Repository
	lists ListAccess
	pub   Publisher
	// now is the server time; tests replace it.
	now func() time.Time
}

// NewService returns a service backed by the given repository. pub is told
// about every change after it is committed; nil means nobody listens.
func NewService(repo Repository, lists ListAccess, pub Publisher) *Service {
	if pub == nil {
		pub = noPublisher{}
	}
	return &Service{repo: repo, lists: lists, pub: pub, now: time.Now}
}

// Create adds an item to a list. If an item with this ID already exists in
// the same list, the request was sent twice (a lost answer, an offline
// retry), and the stored item is returned unchanged. The same holds for an
// item that is not deleted and now lives in another list of the same
// household: someone moved it after the first request. If the ID belongs to
// any other item, it returns ErrIDTaken.
func (s *Service) Create(ctx context.Context, actor, listID uuid.UUID, n NewItem, clock HLC) (Item, error) {
	// Access first: an outsider must not learn anything about the rules.
	l, err := s.requireList(ctx, actor, listID)
	if err != nil {
		return Item{}, err
	}
	if n, err = validateNew(n); err != nil {
		return Item{}, err
	}
	now := s.now()
	clocks, err := newItemClocks(clock, now)
	if err != nil {
		return Item{}, fmt.Errorf("create item: %w", err)
	}

	var (
		created  Item
		recorded activity.Entry
	)
	err = s.repo.InTx(ctx, func(tx Repository) error {
		// The locks come first, see Repository.KeepGroup. A list that was
		// deleted since the check above answers like one gone before it.
		err := tx.LockList(ctx, actor, l.GroupID, listID)
		if errors.Is(err, ErrListNotFound) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		sortKey := n.SortKey.Value
		if !n.SortKey.Set {
			// Older clients send no key: append the item at the end. Two
			// such creates at once may get the same key; then the ID
			// decides their order (ADR 0014), which is fine.
			if sortKey, err = appendKey(ctx, tx, listID); err != nil {
				return err
			}
		}
		created, err = tx.Create(ctx, Item{
			ID:        n.ID,
			ListID:    listID,
			Name:      n.Name,
			Quantity:  n.Quantity,
			Unit:      n.Unit,
			Note:      n.Note,
			SortKey:   sortKey,
			CreatedBy: &actor,
			Clocks:    clocks,
		})
		if err != nil {
			return err
		}
		itemName := created.Name
		recorded, err = tx.RecordActivity(ctx, activity.NewEntry{
			GroupID:   l.GroupID,
			ListID:    created.ListID,
			ActorID:   &actor,
			Kind:      activity.KindAdded,
			ItemName:  &itemName,
			CreatedAt: now,
		})
		if err != nil {
			return err
		}
		return tx.RecordHistory(ctx, suggestion.Record{
			GroupID:  l.GroupID,
			Name:     created.Name,
			Quantity: created.Quantity,
			Unit:     unitToText(created.Unit),
			UsedAt:   now,
		})
	})
	if errors.Is(err, ErrIDTaken) {
		existing, getErr := s.repo.Get(ctx, n.ID)
		if getErr != nil {
			return Item{}, ErrIDTaken
		}
		if existing.ListID == listID {
			return existing, nil
		}
		// The item may have been moved after the first request: then the
		// retry finds it in another list of the same household.
		if !existing.Deleted() {
			elsewhere, err := s.lists.Get(ctx, actor, existing.ListID)
			if err == nil && elsewhere.GroupID == l.GroupID {
				return existing, nil
			}
		}
		return Item{}, ErrIDTaken
	}
	if err != nil {
		return Item{}, fmt.Errorf("create item: %w", err)
	}
	s.pub.ItemChanged(ctx, l.GroupID, actor, created)
	s.pub.ActivityCreated(ctx, recorded)
	return created, nil
}

// ListForList returns the items of a list that are not deleted, in the
// shared order (SortKey, ID).
func (s *Service) ListForList(ctx context.Context, actor, listID uuid.UUID) ([]Item, error) {
	if _, err := s.requireList(ctx, actor, listID); err != nil {
		return nil, err
	}
	items, err := s.repo.ListForList(ctx, listID)
	if err != nil {
		return nil, fmt.Errorf("list items: %w", err)
	}
	return items, nil
}

// ListForGroup returns the active lists of a group and their items that are
// not deleted, in the shared order of each list. Clients load them in one
// go to have them offline (ADR 0006). Archived lists are left out; their
// items load with ListForList when someone opens one.
//
// The answer covers exactly the lists in ListIDs, even those without items:
// the lists and their items are two reads without a common transaction, so
// a list archived in between stays in ListIDs and the client learns about
// the archiving from the event, not from this answer.
func (s *Service) ListForGroup(ctx context.Context, actor, groupID uuid.UUID) (GroupItems, error) {
	lists, err := s.lists.ListForGroup(ctx, actor, groupID, false)
	if errors.Is(err, list.ErrNotFound) {
		return GroupItems{}, ErrGroupNotFound
	}
	if err != nil {
		return GroupItems{}, fmt.Errorf("list lists: %w", err)
	}
	if len(lists) == 0 {
		return GroupItems{}, nil
	}
	ids := make([]uuid.UUID, len(lists))
	for i, l := range lists {
		ids[i] = l.ID
	}
	items, err := s.repo.ListForLists(ctx, ids)
	if err != nil {
		return GroupItems{}, fmt.Errorf("list items: %w", err)
	}
	return GroupItems{ListIDs: ids, Items: items}, nil
}

// DeleteOldTombstones removes the items deleted more than
// TombstoneRetention ago for good. The cleanup job calls it.
func (s *Service) DeleteOldTombstones(ctx context.Context) (int64, error) {
	deleted, err := s.repo.DeleteTombstones(ctx, s.now().Add(-TombstoneRetention))
	if err != nil {
		return 0, fmt.Errorf("delete item tombstones: %w", err)
	}
	return deleted, nil
}

// Get returns one item, also a deleted one (check Deleted).
func (s *Service) Get(ctx context.Context, actor, itemID uuid.UUID) (Item, error) {
	it, _, err := s.find(ctx, actor, itemID)
	return it, err
}

// Update applies a change to an item and returns the item as it is stored
// afterwards. The change is merged per field: a field only changes if the
// clock is newer than the one stored for it (see Accept). A field that loses
// keeps its value, the other fields of the same change still apply. If
// nothing wins, or the item is deleted, the stored item comes back
// unchanged; check Deleted.
func (s *Service) Update(ctx context.Context, actor, itemID uuid.UUID, change Change, clock HLC) (Item, error) {
	// Access first: an outsider must not learn anything about the rules.
	found, l, err := s.find(ctx, actor, itemID)
	if err != nil {
		return Item{}, err
	}
	change, err = validateChange(change)
	if err != nil {
		return Item{}, err
	}
	incoming := change.clocks(clock)
	if len(incoming) == 0 {
		return Item{}, ErrEmptyChange
	}

	var result Item
	// changed and recorded are set inside the transaction and read after it:
	// only a committed change is published.
	var (
		changed  bool
		recorded []activity.Entry
	)
	// One transaction with the row locked: another change to this item
	// waits here until we are done, so it merges against our result.
	err = s.repo.InTx(ctx, func(tx Repository) error {
		changed = false
		recorded = nil
		if err := tx.KeepGroup(ctx, actor, l.GroupID); err != nil {
			return err
		}
		if change.ListID.Set {
			// A move locks its target through the foreign key, but only
			// after the item, against the lock order. So lock it here. A
			// target that is gone is no error yet: the move may be outdated,
			// see requireTarget below.
			err := tx.LockList(ctx, actor, l.GroupID, change.ListID.Value)
			if err != nil && !errors.Is(err, ErrListNotFound) {
				return err
			}
		}
		current, err := tx.GetForUpdate(ctx, found.ID)
		if err != nil {
			return err
		}
		now := s.now()
		won, err := Merge(current.Clocks, incoming, current.Deleted(), now)
		if err != nil {
			return err
		}
		// A sort key that comes with a move to another list was made for
		// the neighbours there. Merge decides listId and sortKey apart, so
		// with an older listId clock than sortKey clock stored, the move can
		// lose and the key win; it would then put the item anywhere in its
		// current list. The key only counts if the move wins. If the item is
		// in the target list already, the key fits and merges as usual.
		if _, moves := won[FieldList]; !moves && change.ListID.Set && change.ListID.Value != current.ListID {
			delete(won, FieldSortKey)
		}
		if len(won) == 0 {
			result = current
			return nil
		}
		// The target is only checked if the move wins: an outdated move is
		// no error (docs/sync.md). A move within the same list needs no
		// check. l.GroupID stays right even if someone moved the item
		// meanwhile, because moves never leave the household.
		//
		// apply is change plus a sort key the server may add below; a copy,
		// so nothing leaks out of the transaction.
		apply := change
		if _, moves := won[FieldList]; moves && change.ListID.Value != current.ListID {
			if err := requireTarget(ctx, tx, l.GroupID, change.ListID.Value); err != nil {
				return err
			}
			// A move without a sort key (older clients, old outbox entries,
			// a target list the client has not loaded) appends the item to
			// the target list. Only now that the move has won: an outdated
			// move must not reorder the item in its current list.
			if !change.SortKey.Set {
				if err := appendMoved(ctx, tx, current, &apply, won, clock, now); err != nil {
					return err
				}
			}
		}
		changed = true

		update := Update{
			Change:    apply.only(won),
			UpdatedBy: &actor,
			UpdatedAt: now,
			Clocks:    won,
		}
		if _, ok := won[FieldChecked]; ok && change.Checked.Value {
			update.CheckedBy = &actor
			update.CheckedAt = &now
		}
		result, err = tx.Apply(ctx, found.ID, update)
		if err != nil {
			return err
		}
		for _, entry := range activityForUpdate(l.GroupID, actor, current, result, won, now) {
			e, err := tx.RecordActivity(ctx, entry)
			if err != nil {
				return err
			}
			recorded = append(recorded, e)
		}
		if _, ok := won[FieldName]; ok {
			if err := tx.RecordHistoryRename(ctx, suggestion.Record{
				GroupID:  l.GroupID,
				Name:     result.Name,
				Quantity: result.Quantity,
				Unit:     unitToText(result.Unit),
				UsedAt:   now,
			}); err != nil {
				return err
			}
		}
		_, qtyWon := won[FieldQuantity]
		_, unitWon := won[FieldUnit]
		if (qtyWon || unitWon) && result.Quantity != nil {
			if err := tx.UpdateHistoryQuantity(ctx, suggestion.QuantityUpdate{
				GroupID:  l.GroupID,
				Name:     result.Name,
				Quantity: result.Quantity,
				Unit:     unitToText(result.Unit),
			}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		if errors.Is(err, ErrNotFound) || errors.Is(err, ErrInvalidHLC) || errors.Is(err, ErrUnknownField) ||
			errors.Is(err, ErrListNotFound) || errors.Is(err, ErrListArchived) || errors.Is(err, ErrInvalidSortKey) ||
			errors.Is(err, ErrListOrderFull) {
			return Item{}, err
		}
		return Item{}, fmt.Errorf("update item: %w", err)
	}
	// After the commit, so a listener who reads the database finds the change.
	// Nothing is published if no field won: nothing was stored.
	if changed {
		s.pub.ItemChanged(ctx, l.GroupID, actor, result)
		for _, entry := range recorded {
			s.pub.ActivityCreated(ctx, entry)
		}
	}
	return result, nil
}

// Delete turns an item into a tombstone. Deleting always wins over edits,
// and deleting twice is harmless. It returns the stored item.
func (s *Service) Delete(ctx context.Context, actor, itemID uuid.UUID) (Item, error) {
	found, l, err := s.find(ctx, actor, itemID)
	if err != nil {
		return Item{}, err
	}
	var (
		deleted     Item
		justDeleted bool
		recorded    activity.Entry
	)
	err = s.repo.InTx(ctx, func(tx Repository) error {
		justDeleted = false
		if err := tx.KeepGroup(ctx, actor, l.GroupID); err != nil {
			return err
		}
		current, err := tx.GetForUpdate(ctx, found.ID)
		if err != nil {
			return err
		}
		if current.Deleted() {
			deleted = current
			return nil
		}
		deleted, err = tx.MarkDeleted(ctx, found.ID)
		if err != nil {
			return err
		}
		justDeleted = true
		itemName := current.Name
		recorded, err = tx.RecordActivity(ctx, activity.NewEntry{
			GroupID:   l.GroupID,
			ListID:    current.ListID,
			ActorID:   &actor,
			Kind:      activity.KindDeleted,
			ItemName:  &itemName,
			CreatedAt: s.now(),
		})
		return err
	})
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return Item{}, ErrNotFound
		}
		return Item{}, fmt.Errorf("delete item: %w", err)
	}
	if justDeleted {
		s.pub.ItemDeleted(ctx, l.GroupID, actor, deleted)
		s.pub.ActivityCreated(ctx, recorded)
	}
	return deleted, nil
}

// RemoveChecked deletes the given items of a list at once ("remove checked
// items"). The client names the items it showed as checked, so an item that
// someone checked while the request was on its way stays. Only items that
// are still checked are deleted: one unchecked meanwhile is needed again.
// IDs of other lists and unknown items are skipped.
//
// It returns all tombstones among the given items of the list, in no
// particular order: the new ones and those deleted before. So a retried
// call, whose first answer got lost, answers the same as the first one.
// The event and the activity name only the items this call deleted.
//
// It returns ErrListNotFound if the list, its household or the actor's
// account is deleted at the same moment, and ErrNotFound if the actor cannot
// see the list in the first place. The client drops both silently (#458).
func (s *Service) RemoveChecked(ctx context.Context, actor, listID uuid.UUID, itemIDs []uuid.UUID) ([]Item, error) {
	// Access first: an outsider must not learn anything about the rules.
	l, err := s.requireList(ctx, actor, listID)
	if err != nil {
		return nil, err
	}
	if len(itemIDs) > MaxRemoveItems {
		return nil, fmt.Errorf("%w: more than %d", ErrTooManyItems, MaxRemoveItems)
	}

	var (
		deleted    []Item // deleted by this call
		tombstones []Item // all named tombstones, deleted included
		recorded   activity.Entry
	)
	err = s.repo.InTx(ctx, func(tx Repository) error {
		// The list, too, so a deletion at the same moment is over before
		// this looks for the items, and the answer is ErrListNotFound.
		err := tx.LockList(ctx, actor, l.GroupID, listID)
		if err != nil {
			return err
		}
		deleted, err = tx.MarkCheckedDeleted(ctx, listID, itemIDs)
		if err != nil {
			return err
		}
		// In the same transaction, so this sees the new tombstones, too.
		tombstones, err = tx.Tombstones(ctx, listID, itemIDs)
		if err != nil {
			return err
		}
		if len(deleted) == 0 {
			return nil
		}
		count := len(deleted)
		recorded, err = tx.RecordActivity(ctx, activity.NewEntry{
			GroupID:   l.GroupID,
			ListID:    listID,
			ActorID:   &actor,
			Kind:      activity.KindCheckedRemoved,
			Detail:    &activity.Detail{Count: &count},
			CreatedAt: s.now(),
		})
		return err
	})
	if err != nil {
		return nil, fmt.Errorf("remove checked items: %w", err)
	}
	// One event for all of them, and none if nothing changed.
	if len(deleted) > 0 {
		s.pub.ItemsDeleted(ctx, l.GroupID, listID, actor, deleted)
		s.pub.ActivityCreated(ctx, recorded)
	}
	return tombstones, nil
}

// find loads an item and checks that the actor may see its list. It returns
// the item together with its list. It returns ErrNotFound if the item does
// not exist or the actor is not a member.
func (s *Service) find(ctx context.Context, actor, itemID uuid.UUID) (Item, list.List, error) {
	it, err := s.repo.Get(ctx, itemID)
	if errors.Is(err, ErrNotFound) {
		return Item{}, list.List{}, ErrNotFound
	}
	if err != nil {
		return Item{}, list.List{}, fmt.Errorf("get item: %w", err)
	}
	l, err := s.requireList(ctx, actor, it.ListID)
	if err != nil {
		return Item{}, list.List{}, err
	}
	return it, l, nil
}

// requireList returns the list if the actor may see it, and ErrNotFound
// otherwise.
func (s *Service) requireList(ctx context.Context, actor, listID uuid.UUID) (list.List, error) {
	l, err := s.lists.Get(ctx, actor, listID)
	if errors.Is(err, list.ErrNotFound) {
		return list.List{}, ErrNotFound
	}
	if err != nil {
		return list.List{}, fmt.Errorf("get list: %w", err)
	}
	return l, nil
}

// requireTarget checks the list an item moves to: one of the same household,
// and active. That the actor belongs to the household is checked before the
// transaction (see find).
func requireTarget(ctx context.Context, tx Repository, groupID, listID uuid.UUID) error {
	archived, err := tx.ListArchived(ctx, groupID, listID)
	if errors.Is(err, ErrListNotFound) {
		return ErrListNotFound
	}
	if err != nil {
		return fmt.Errorf("get target list: %w", err)
	}
	if archived {
		return ErrListArchived
	}
	return nil
}

// appendKey returns a sort key after the last item of the list, checked items
// included. It returns ErrListOrderFull if that key would be refused from a
// client (outside the head range) or there is no room left.
func appendKey(ctx context.Context, tx Repository, listID uuid.UUID) (string, error) {
	last, err := tx.MaxSortKey(ctx, listID)
	if err != nil {
		return "", fmt.Errorf("max sort key: %w", err)
	}
	return keyAfter(last)
}

// keyAfter returns the next sort key after last, the largest one of a list
// ("" for an empty list), or ErrListOrderFull, see appendKey.
func keyAfter(last string) (string, error) {
	key, err := fracindex.KeyBetween(last, "")
	if errors.Is(err, fracindex.ErrKeyTooLong) {
		return "", fmt.Errorf("%w: after %q", ErrListOrderFull, last)
	}
	if err != nil {
		return "", fmt.Errorf("append after %q: %w", last, err)
	}
	if !inHeadRange(key) {
		return "", fmt.Errorf("%w: %q is out of range", ErrListOrderFull, key)
	}
	return key, nil
}

// appendMoved gives an item that has just won a move without a sort key a key
// at the end of the target list. The key merges like one the client sent,
// with the clock of the move as it was sent: it is only written if no newer
// reorder of the item is stored. If it wins, it joins won and apply.
func appendMoved(ctx context.Context, tx Repository, current Item, apply *Change, won Clocks, sent HLC, now time.Time) error {
	keyWon, err := Merge(current.Clocks, Clocks{FieldSortKey: sent}, false, now)
	if err != nil {
		return err
	}
	if _, ok := keyWon[FieldSortKey]; !ok {
		return nil
	}
	key, err := appendKey(ctx, tx, apply.ListID.Value)
	if err != nil {
		return err
	}
	won[FieldSortKey] = keyWon[FieldSortKey]
	apply.SortKey = Some(key)
	return nil
}

// newItemClocks returns the clocks of a new item. It stamps all its fields
// with the clock of its creation, so an edit made before it existed cannot
// win. Merge also limits a clock that runs too far ahead.
func newItemClocks(clock HLC, now time.Time) (Clocks, error) {
	stamps := Clocks{}
	for _, f := range []Field{FieldName, FieldQuantity, FieldUnit, FieldNote, FieldChecked, FieldList, FieldSortKey} {
		stamps[f] = clock
	}
	return Merge(nil, stamps, false, now)
}

// validateNew checks a new item and returns it with cleaned fields. n is a
// copy, so the caller's item stays as it is.
func validateNew(n NewItem) (NewItem, error) {
	if n.ID == uuid.Nil {
		return NewItem{}, ErrInvalidID
	}
	var err error
	if n.Name, err = NormalizeName(n.Name); err != nil {
		return NewItem{}, err
	}
	if n.Quantity, err = checkQuantity(n.Quantity); err != nil {
		return NewItem{}, err
	}
	if n.Unit, err = checkUnit(n.Unit); err != nil {
		return NewItem{}, err
	}
	if n.Note, err = normalizeNote(n.Note); err != nil {
		return NewItem{}, err
	}
	if n.SortKey.Set {
		if err := checkSortKey(n.SortKey.Value); err != nil {
			return NewItem{}, err
		}
	}
	return n, nil
}

// validateChange checks and cleans the fields a change sets.
func validateChange(c Change) (Change, error) {
	var err error
	if c.Name.Set {
		if c.Name.Value, err = NormalizeName(c.Name.Value); err != nil {
			return Change{}, err
		}
	}
	if c.Quantity.Set {
		if c.Quantity.Value, err = checkQuantity(c.Quantity.Value); err != nil {
			return Change{}, err
		}
	}
	if c.Unit.Set {
		if c.Unit.Value, err = checkUnit(c.Unit.Value); err != nil {
			return Change{}, err
		}
	}
	if c.Note.Set {
		if c.Note.Value, err = normalizeNote(c.Note.Value); err != nil {
			return Change{}, err
		}
	}
	if c.SortKey.Set {
		if err := checkSortKey(c.SortKey.Value); err != nil {
			return Change{}, err
		}
	}
	return c, nil
}

// checkSortKey accepts a valid fractional index key (ADR 0014) whose head is
// in the accepted range.
func checkSortKey(key string) error {
	if err := fracindex.Validate(key); err != nil {
		return fmt.Errorf("%w: %w", ErrInvalidSortKey, err)
	}
	if !inHeadRange(key) {
		return fmt.Errorf("%w: %q starts outside %c..%c", ErrInvalidSortKey, key, MinSortKeyHead, MaxSortKeyHead)
	}
	return nil
}

// inHeadRange reports whether the head of a valid key is between
// MinSortKeyHead and MaxSortKeyHead.
func inHeadRange(key string) bool {
	return key[0] >= MinSortKeyHead && key[0] <= MaxSortKeyHead
}

// NormalizeName trims the name and checks its length in characters. It refuses
// the NUL character, which JSON can carry as "\u0000": PostgreSQL cannot store
// it. Package itemcategory uses it, too: whatever names an item can be
// assigned to a category.
func NormalizeName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", fmt.Errorf("%w: name is empty", ErrInvalidName)
	}
	if strings.ContainsRune(name, 0) {
		return "", fmt.Errorf("%w: name has a NUL character", ErrInvalidName)
	}
	if utf8.RuneCountInString(name) > MaxNameLength {
		return "", fmt.Errorf("%w: name is longer than %d characters", ErrInvalidName, MaxNameLength)
	}
	return name, nil
}

// checkQuantity accepts nil (no quantity) or a finite number above 0.
func checkQuantity(q *float64) (*float64, error) {
	if q == nil {
		return nil, nil
	}
	if math.IsNaN(*q) || math.IsInf(*q, 0) || *q <= 0 || *q > MaxQuantity {
		return nil, fmt.Errorf("%w: must be above 0 and at most %d", ErrInvalidQuantity, MaxQuantity)
	}
	v := *q
	return &v, nil
}

// checkUnit accepts nil (no unit) or a unit from the fixed set.
func checkUnit(u *Unit) (*Unit, error) {
	if u == nil {
		return nil, nil
	}
	if !u.Valid() {
		return nil, fmt.Errorf("%w: %q", ErrInvalidUnit, *u)
	}
	v := *u
	return &v, nil
}

// normalizeNote trims the note. An empty note is the same as none. Like
// NormalizeName, it refuses the NUL character.
func normalizeNote(note *string) (*string, error) {
	if note == nil {
		return nil, nil
	}
	trimmed := strings.TrimSpace(*note)
	if trimmed == "" {
		return nil, nil
	}
	if strings.ContainsRune(trimmed, 0) {
		return nil, fmt.Errorf("%w: note has a NUL character", ErrInvalidNote)
	}
	if utf8.RuneCountInString(trimmed) > MaxNoteLength {
		return nil, fmt.Errorf("%w: note is longer than %d characters", ErrInvalidNote, MaxNoteLength)
	}
	return &trimmed, nil
}
