package item

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/activity"
	"tuolino/internal/recipe"
	"tuolino/internal/suggestion"
)

const (
	// MaxNameLength and MaxNoteLength are in characters, not bytes. The
	// database checks the same limits.
	MaxNameLength = 100
	MaxNoteLength = 500
	// MaxQuantity is a sanity limit: nobody buys more than this of anything.
	MaxQuantity = 100_000
	// MinSortKeyHead and MaxSortKeyHead bound the first character of a sort
	// key, so its integer part has at most 5 characters (ADR 0014). A key
	// near the largest integer would leave appending only the fraction, which
	// fills up after a few hundred items and then blocks every append to the
	// list. 5 characters still take some 15 million appends.
	MinSortKeyHead = 'W'
	MaxSortKeyHead = 'd'
	// MaxRemoveItems is how many items one RemoveChecked may name. It keeps
	// the request and the statement small; no shopping trip checks more.
	MaxRemoveItems = 500
	// MaxBatchItems is how many entries one AddBatch may have, creates and
	// updates together: as many as a recipe has ingredients.
	MaxBatchItems = 100
	// TombstoneRetention is how long a deleted item is kept as a tombstone,
	// so a late offline edit still finds it and loses ("delete wins"). The
	// outbox of the client drops changes older than this (ADR 0006).
	TombstoneRetention = 30 * 24 * time.Hour
)

var (
	// ErrNotFound means the item does not exist or the user is not a member
	// of its group. Both look the same to the caller.
	ErrNotFound = errors.New("item not found")
	// ErrIDTaken means the ID the client chose belongs to an item of another
	// household or a deleted item of another list. The same ID in the same
	// list, or on a live item moved to another list of the household, is a
	// repeated request and no error.
	ErrIDTaken = errors.New("item id already used elsewhere")
	// ErrGroupNotFound means the group does not exist or the user is not a
	// member of it.
	ErrGroupNotFound = errors.New("group not found")
	// ErrInvalidID means the ID is the zero UUID.
	ErrInvalidID = errors.New("invalid item id")
	// ErrInvalidName means the name is empty or too long after trimming.
	ErrInvalidName = errors.New("invalid item name")
	// ErrInvalidQuantity means the quantity is not a number between 0
	// (exclusive) and MaxQuantity.
	ErrInvalidQuantity = errors.New("invalid quantity")
	// ErrInvalidUnit means the unit is not one of the fixed set.
	ErrInvalidUnit = errors.New("invalid unit")
	// ErrInvalidNote means the note is too long.
	ErrInvalidNote = errors.New("invalid note")
	// ErrEmptyChange means an update names no field at all.
	ErrEmptyChange = errors.New("change contains no field")
	// ErrTooManyItems means a RemoveChecked names more than MaxRemoveItems
	// items.
	ErrTooManyItems = errors.New("too many items")
	// ErrInvalidBatch means a batch has no entry, more than MaxBatchItems, or
	// names an ID twice.
	ErrInvalidBatch = errors.New("invalid batch")
	// ErrListNotFound means the target list of a move or a batch does not
	// exist, belongs to another household or the actor cannot see it. Also,
	// the list was deleted while its checked items were being removed.
	ErrListNotFound = errors.New("target list not found")
	// ErrListArchived means the target list of a move is archived.
	ErrListArchived = errors.New("target list archived")
	// ErrInvalidSortKey means the sort key is not a valid fractional index
	// key (see fracindex.Validate), for example too long, or its integer
	// part is outside the range the server accepts (see MinSortKeyHead).
	ErrInvalidSortKey = errors.New("invalid item sort key")
	// ErrListOrderFull means the server cannot append an item to the end of
	// the list: the next key would leave the accepted range or grow too long.
	// The request itself is fine; a client that sends a key of its own still
	// gets through.
	ErrListOrderFull = errors.New("no room at the end of the list order")
)

// Unit is how a quantity is measured. The set is fixed (docs/data-model.md);
// the UI translates the names.
type Unit string

const (
	UnitPiece      Unit = "piece"
	UnitGram       Unit = "g"
	UnitKilogram   Unit = "kg"
	UnitMilliliter Unit = "ml"
	UnitLiter      Unit = "l"
	UnitPack       Unit = "pack"
)

// Valid reports whether u is one of the units above.
func (u Unit) Valid() bool {
	switch u {
	case UnitPiece, UnitGram, UnitKilogram, UnitMilliliter, UnitLiter, UnitPack:
		return true
	}
	return false
}

// Item is a stored item.
type Item struct {
	ID     uuid.UUID
	ListID uuid.UUID
	Name   string
	// Quantity, Unit and Note are nil if not set.
	Quantity *float64
	Unit     *Unit
	Note     *string
	Checked  bool
	// SortKey places the item in the shared order of its list: items are
	// ordered by (SortKey, ID), byte by byte (ADR 0014).
	SortKey string
	// RecipeID is the recipe the item came from (ADR 0017). It is nil if it
	// came from none or if that recipe was deleted. Only creating an item
	// sets it; no edit changes it, so it has no clock.
	RecipeID *uuid.UUID
	// CheckedBy and CheckedAt are only set while the item is checked; the
	// person is nil if they deleted their account.
	CheckedBy *uuid.UUID
	CheckedAt *time.Time
	// CreatedBy is nil if the person deleted their account.
	CreatedBy *uuid.UUID
	CreatedAt time.Time
	// UpdatedBy is nil if the person deleted their account.
	UpdatedBy *uuid.UUID
	UpdatedAt time.Time
	// DeletedAt is set for a tombstone: the item is gone for the users, but
	// stays so that offline devices learn about the deletion.
	DeletedAt *time.Time
	// Clocks holds the clock of the latest accepted change per field.
	Clocks Clocks
	// ServerSeq orders changes across lists and items (docs/data-model.md).
	ServerSeq int64
}

// Deleted reports whether the item is a tombstone.
func (i Item) Deleted() bool {
	return i.DeletedAt != nil
}

// GroupItems is the answer to "all items of a group": the active lists it
// covers and their items that are not deleted.
type GroupItems struct {
	// ListIDs names every active list of the group the answer covers, also
	// the ones without items. Without it a client could not tell an empty
	// list from one the answer does not know about.
	ListIDs []uuid.UUID
	Items   []Item
}

// NewItem is what a client sends to create an item.
type NewItem struct {
	// ID is chosen by the client (a UUIDv7), so it can create items offline.
	ID       uuid.UUID
	Name     string
	Quantity *float64
	Unit     *Unit
	Note     *string
	// SortKey is where the client placed the item. Left out (not Set), the
	// server appends the item at the end of the list.
	SortKey Optional[string]
}

// Batch puts the ingredients of a recipe on a list in one go (ADR 0017). The
// client has scaled, converted and added up the amounts already.
type Batch struct {
	// RecipeID is the recipe the ingredients come from.
	RecipeID uuid.UUID
	Creates  []NewItem
	Updates  []BatchUpdate
}

// ids returns every ID the batch names, in its order: the new items, then
// each existing item followed by its fallback.
func (b Batch) ids() []uuid.UUID {
	out := make([]uuid.UUID, 0, len(b.Creates)+2*len(b.Updates))
	for _, n := range b.Creates {
		out = append(out, n.ID)
	}
	for _, u := range b.Updates {
		out = append(out, u.ItemID, u.Fallback.ID)
	}
	return out
}

// BatchUpdate raises the amount of an item that is already on the list.
type BatchUpdate struct {
	ItemID uuid.UUID
	// Quantity is the new total, not the difference. Unit is nil for none.
	Quantity float64
	Unit     *Unit
	// Note is nil if the note stays as it is.
	Note *NoteChange
	// Fallback is the recipe's amount alone. It becomes a new item if the
	// existing one is no longer open on the list.
	Fallback NewItem
}

// NoteChange replaces the note From, the one the client saw, by To. nil is
// "no note" for both. If the stored note is another one, it stays.
type NoteChange struct {
	From, To *string
}

// BatchResult is the state of every item a batch names, after the batch:
// Items those that exist, in whatever list of the household, and Deleted the
// tombstones.
type BatchResult struct {
	Items   []Item
	Deleted []Item
}

// Optional is a value in a change that may be left out. The zero value means
// "leave as it is". For a field that can be empty, T is a pointer, and Some(nil)
// means "clear it": Optional[*float64] tells apart "keep the quantity",
// "set it to 2" and "remove it".
type Optional[T any] struct {
	Set   bool
	Value T
}

// Some returns an Optional that carries v.
func Some[T any](v T) Optional[T] {
	return Optional[T]{Set: true, Value: v}
}

// Change is an edit of an item. Only the fields that are set are changed.
type Change struct {
	Name     Optional[string]
	Quantity Optional[*float64]
	Unit     Optional[*Unit]
	Note     Optional[*string]
	Checked  Optional[bool]
	// ListID moves the item to another list. The service checks the target.
	ListID Optional[uuid.UUID]
	// SortKey moves the item within its list (or places it in the target
	// list of a move).
	SortKey Optional[string]
}

// clocks returns the clock for every field the change sets.
func (c Change) clocks(clock HLC) Clocks {
	out := Clocks{}
	if c.Name.Set {
		out[FieldName] = clock
	}
	if c.Quantity.Set {
		out[FieldQuantity] = clock
	}
	if c.Unit.Set {
		out[FieldUnit] = clock
	}
	if c.Note.Set {
		out[FieldNote] = clock
	}
	if c.Checked.Set {
		out[FieldChecked] = clock
	}
	if c.ListID.Set {
		out[FieldList] = clock
	}
	if c.SortKey.Set {
		out[FieldSortKey] = clock
	}
	return out
}

// only returns the change reduced to the fields in won.
func (c Change) only(won Clocks) Change {
	var out Change
	if _, ok := won[FieldName]; ok {
		out.Name = c.Name
	}
	if _, ok := won[FieldQuantity]; ok {
		out.Quantity = c.Quantity
	}
	if _, ok := won[FieldUnit]; ok {
		out.Unit = c.Unit
	}
	if _, ok := won[FieldNote]; ok {
		out.Note = c.Note
	}
	if _, ok := won[FieldChecked]; ok {
		out.Checked = c.Checked
	}
	if _, ok := won[FieldList]; ok {
		out.ListID = c.ListID
	}
	if _, ok := won[FieldSortKey]; ok {
		out.SortKey = c.SortKey
	}
	return out
}

// Update is what the service tells the repository to write: the fields that
// won the merge, who checked the item and when, who changed it and when, and
// the clocks to store.
type Update struct {
	Change
	// CheckedBy and CheckedAt belong to Checked: both are set when the item
	// gets checked and nil when it gets unchecked.
	CheckedBy *uuid.UUID
	CheckedAt *time.Time
	// UpdatedBy and UpdatedAt record who made the change and when (server time).
	UpdatedBy *uuid.UUID
	UpdatedAt time.Time
	Clocks    Clocks
}

// Repository stores items. The service has already checked who may do what;
// methods that look up one item return ErrNotFound if it does not exist.
type Repository interface {
	// InTx runs fn with a repository whose methods all share one database
	// transaction. If fn returns an error, nothing fn did is stored.
	InTx(ctx context.Context, fn func(tx Repository) error) error

	// Create stores a new item. It returns ErrIDTaken if the ID exists.
	Create(ctx context.Context, item Item) (Item, error)
	Get(ctx context.Context, itemID uuid.UUID) (Item, error)
	// GetForUpdate is Get, and blocks other transactions that lock the same
	// item until this one ends. Only meaningful inside InTx.
	GetForUpdate(ctx context.Context, itemID uuid.UUID) (Item, error)
	// LockInGroup returns those of the given items that are in any list of
	// the group, tombstones included, and locks them like GetForUpdate.
	// Unknown IDs and items of other groups are skipped.
	LockInGroup(ctx context.Context, groupID uuid.UUID, itemIDs []uuid.UUID) ([]Item, error)
	// ListInGroup is LockInGroup without the locks.
	ListInGroup(ctx context.Context, groupID uuid.UUID, itemIDs []uuid.UUID) ([]Item, error)
	// HasBatch reports whether the group's activity has the batch with this
	// clock, the one the device sent. Only meaningful after LockInGroup, see
	// batchRun.write.
	HasBatch(ctx context.Context, groupID uuid.UUID, clock HLC) (bool, error)
	// KeepGroup keeps the actor's account and then the group from being
	// deleted until the transaction ends. Every write that records an
	// activity takes these locks before it locks an item, see ADR 0017. It
	// returns ErrNotFound if one of them is gone.
	KeepGroup(ctx context.Context, actor, groupID uuid.UUID) error
	// LockList is KeepGroup and then keeps the list from being deleted, too.
	// It returns ErrListNotFound if one of them is gone, or if the list
	// belongs to another group.
	LockList(ctx context.Context, actor, groupID, listID uuid.UUID) error
	// ListArchived reports whether the list is archived right now. LockList
	// does not answer that itself: its lock does not stop anybody from
	// archiving the list, so the answer could be outdated after waiting for
	// an item. It returns ErrListNotFound like LockList.
	ListArchived(ctx context.Context, groupID, listID uuid.UUID) (bool, error)
	// RecipeSource returns the recipe as the origin of items on a list of
	// the group and keeps it from being deleted until the transaction ends.
	// It returns recipe.ErrNotFound if it does not exist or viewer may not
	// read it.
	RecipeSource(ctx context.Context, viewer, groupID, recipeID uuid.UUID) (recipe.Source, error)
	// ListForList returns the items of a list that are not deleted, in the
	// shared order (SortKey, ID).
	ListForList(ctx context.Context, listID uuid.UUID) ([]Item, error)
	// ListForLists does the same for several lists at once.
	ListForLists(ctx context.Context, listIDs []uuid.UUID) ([]Item, error)
	// MaxSortKey returns the largest sort key of the items of a list that
	// are not deleted, checked ones included, or "" if there are none.
	MaxSortKey(ctx context.Context, listID uuid.UUID) (string, error)
	// Apply writes the update and draws a new server_seq. It returns
	// ErrListNotFound if the target list of a move vanished meanwhile.
	Apply(ctx context.Context, itemID uuid.UUID, update Update) (Item, error)
	// MarkDeleted turns the item into a tombstone. For a tombstone already,
	// it changes nothing.
	MarkDeleted(ctx context.Context, itemID uuid.UUID) (Item, error)
	// MarkCheckedDeleted turns those of the given items into tombstones that
	// belong to the list, are checked and not deleted yet, all at once. It
	// returns the new tombstones in no particular order; IDs it skips are
	// not an error.
	MarkCheckedDeleted(ctx context.Context, listID uuid.UUID, itemIDs []uuid.UUID) ([]Item, error)
	// Tombstones returns those of the given items that belong to the list
	// and are deleted, in no particular order. Unknown IDs are skipped.
	Tombstones(ctx context.Context, listID uuid.UUID, itemIDs []uuid.UUID) ([]Item, error)
	// DeleteTombstones removes the items deleted before cutoff for good and
	// returns how many.
	DeleteTombstones(ctx context.Context, cutoff time.Time) (int64, error)
	// RecordActivity stores an activity entry for an accepted item change.
	// Called inside InTx so item state and activity commit or roll back
	// together.
	RecordActivity(ctx context.Context, entry activity.NewEntry) (activity.Entry, error)
	// RecordHistory upserts the item into the household's autocomplete history.
	// Called inside InTx on Create so item state and history commit together.
	RecordHistory(ctx context.Context, rec suggestion.Record) error
	// RecordHistoryUses counts one use for each name in the autocomplete
	// history and leaves the remembered quantities alone.
	RecordHistoryUses(ctx context.Context, uses suggestion.Uses) error
	// RecordHistoryRename records the new name after a winning rename in the
	// autocomplete history without incrementing use_count.
	RecordHistoryRename(ctx context.Context, rec suggestion.Record) error
	// UpdateHistoryQuantity updates the remembered quantity and unit in the
	// household's autocomplete history when either field wins an Update merge.
	UpdateHistoryQuantity(ctx context.Context, upd suggestion.QuantityUpdate) error
}
