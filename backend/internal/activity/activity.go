// Package activity holds the household activity log domain: reading the feed
// with keyset paging and cleaning up old entries. Item and list changes write
// into the same table inside their own transactions via CreateIn.
package activity

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/group"
)

const (
	// DefaultLimit is how many entries a page returns when the caller omits
	// limit.
	DefaultLimit = 30
	// MaxLimit caps the page size so one request cannot scan the whole table.
	MaxLimit = 100
	// Retention is how long activity entries are kept before the cleanup job
	// deletes them (same window as item tombstones, ADR 0008).
	Retention = 30 * 24 * time.Hour
)

var (
	// ErrGroupNotFound means the group does not exist or the user is not a
	// member. Both look the same to the caller.
	ErrGroupNotFound = errors.New("group not found")
	// ErrInvalidCursor means the before cursor could not be decoded.
	ErrInvalidCursor = errors.New("invalid activity cursor")
	// ErrInvalidLimit means the requested page size is outside 1..MaxLimit.
	ErrInvalidLimit = errors.New("invalid activity limit")
)

// Kind says what happened to an item or a list. The set is fixed
// (docs/data-model.md) and checked by the database.
type Kind string

const (
	KindAdded          Kind = "added"
	KindChecked        Kind = "checked"
	KindUnchecked      Kind = "unchecked"
	KindChanged        Kind = "changed"
	KindMoved          Kind = "moved"
	KindDeleted        Kind = "deleted"
	KindCheckedRemoved Kind = "checkedRemoved"
	// KindRecipeAdded stands for all ingredients of a recipe that one
	// request put on the list (ADR 0017).
	KindRecipeAdded Kind = "recipeAdded"

	KindListCreated    Kind = "listCreated"
	KindListRenamed    Kind = "listRenamed"
	KindListArchived   Kind = "listArchived"
	KindListUnarchived Kind = "listUnarchived"
	KindListDeleted    Kind = "listDeleted"
)

// ChangedField names an item field that changed in a KindChanged entry.
type ChangedField string

const (
	ChangedName     ChangedField = "name"
	ChangedQuantity ChangedField = "quantity"
	ChangedUnit     ChangedField = "unit"
	ChangedNote     ChangedField = "note"
)

// Detail holds kind-specific extra data stored as JSONB in the database.
type Detail struct {
	Fields     []ChangedField `json:"fields,omitempty"`
	Name       *string        `json:"name,omitempty"`
	Quantity   *float64       `json:"quantity,omitempty"`
	Unit       *string        `json:"unit,omitempty"`
	Note       *string        `json:"note,omitempty"`
	FromListID *uuid.UUID     `json:"fromListId,omitempty"`
	FromName   *string        `json:"fromName,omitempty"`
	Count      *int           `json:"count,omitempty"`
	// RecipeID and RecipeName belong to KindRecipeAdded. The name is only
	// there if every member of the household may read the recipe: all of
	// them see the entry.
	RecipeID   *uuid.UUID `json:"recipeId,omitempty"`
	RecipeName *string    `json:"recipeName,omitempty"`
	// BatchClock belongs to KindRecipeAdded, too: the clock of the batch as
	// the device sent it. It recognises a batch that arrives again (ADR
	// 0017) and stays on the server: no response and no event has it.
	BatchClock *string `json:"batchClock,omitempty"`
}

// NewEntry is an activity entry to be stored inside a domain transaction.
type NewEntry struct {
	GroupID   uuid.UUID
	ListID    uuid.UUID
	ActorID   *uuid.UUID
	Kind      Kind
	ItemName  *string
	ListName  *string
	Detail    *Detail
	CreatedAt time.Time
}

// Entry is a stored activity entry enriched with the actor's current profile.
type Entry struct {
	ID      uuid.UUID
	GroupID uuid.UUID
	ListID  uuid.UUID
	// ActorID is nil and ActorName/ActorAvatarURL are empty if the user
	// deleted their account.
	ActorID        *uuid.UUID
	ActorName      string
	ActorAvatarURL string
	Kind           Kind
	// ItemName is nil for KindCheckedRemoved, KindRecipeAdded and list kinds.
	ItemName *string
	// ListName is the list name at the time of the action; set for list
	// kinds, nil for item kinds.
	ListName  *string
	Detail    *Detail
	CreatedAt time.Time
}

// Page is one slice of a group's activity feed, newest first.
type Page struct {
	Entries []Entry
	// NextCursor is passed back as before to load older entries; empty on
	// the last page.
	NextCursor string
}

// MemberLookup checks whether a user belongs to a group. *group.PostgresRepository
// satisfies it, like in list.Service.
type MemberLookup interface {
	MemberRole(ctx context.Context, groupID, userID uuid.UUID) (group.Role, error)
}

// Repository reads and cleans up activity entries. Writes happen inside the
// changing domain's transaction via CreateIn.
type Repository interface {
	// ListForGroup returns at most limit entries of the group, newest first.
	// If before is non-nil, only entries strictly older than before are
	// returned.
	ListForGroup(ctx context.Context, groupID uuid.UUID, before *Cursor, limit int) ([]Entry, error)
	// DeleteOlderThan removes entries with created_at before cutoff and
	// returns how many were deleted.
	DeleteOlderThan(ctx context.Context, cutoff time.Time) (int64, error)
}
