// Package suggestion holds the household item history domain used for
// autocomplete suggestions (ADR 0013). Item creations and quantity/unit edits
// update the table inside their own transactions via RecordIn and
// UpdateQuantityIn. The same entries hold the category the household assigned
// to a name (#139); package itemcategory writes it via SetCategoryIn.
package suggestion

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/group"
)

// MaxSuggestions caps how many history entries GET /groups/{groupId}/suggestions
// returns per household, ordered by most recently used. Entries with a
// category come on top of it.
const MaxSuggestions = 500

// ErrGroupNotFound means the group does not exist or the user is not a member.
// Both look the same to the caller.
var ErrGroupNotFound = errors.New("group not found")

// Suggestion is one entry in a household's item history.
type Suggestion struct {
	ID         uuid.UUID
	Name       string
	Quantity   *float64
	Unit       *string
	UseCount   int
	LastUsedAt time.Time
	// Category is what the household assigned to the name, nil for none.
	Category *string
	// CategoryClock is the clock (item.HLC) of the latest assignment, nil if
	// there never was one. A clock without a category means the household
	// went back to the computed category. Both are plain strings because
	// package item imports this one.
	CategoryClock *string
}

// Record is the data written to item_history when an item is created.
type Record struct {
	GroupID  uuid.UUID
	Name     string
	Quantity *float64
	Unit     *string
	UsedAt   time.Time
}

// Uses counts one use for each name at once: the items a recipe put on a
// list (ADR 0017). Without quantities, because those of a recipe are not what
// the household usually buys.
type Uses struct {
	GroupID uuid.UUID
	Names   []string
	UsedAt  time.Time
}

// QuantityUpdate syncs the remembered quantity and unit of an existing history
// entry when a user edits an item's quantity or unit.
type QuantityUpdate struct {
	GroupID  uuid.UUID
	Name     string
	Quantity *float64
	Unit     *string
}

// CategoryUpdate assigns a name to a category. A nil Category goes back to the
// computed one.
type CategoryUpdate struct {
	GroupID  uuid.UUID
	Name     string
	Category *string
	// Clock is the valid item.HLC to store, already limited by item.Accept.
	Clock string
	// SetAt becomes LastUsedAt if the name has no entry yet.
	SetAt time.Time
}

// MemberLookup checks whether a user belongs to a group. *group.PostgresRepository
// satisfies it, like in list.Service and activity.Service.
type MemberLookup interface {
	MemberRole(ctx context.Context, groupID, userID uuid.UUID) (group.Role, error)
}

// Repository reads and deletes household item suggestions. Writes happen inside
// the item domain's transaction via RecordIn and UpdateQuantityIn.
type Repository interface {
	// ListForGroup returns the limit most recently used suggestions of the
	// group plus every older one with a category, most recently used first.
	ListForGroup(ctx context.Context, groupID uuid.UUID, limit int) ([]Suggestion, error)
	// Delete removes a single suggestion of the group. Deleting an unknown ID
	// is a no-op.
	Delete(ctx context.Context, groupID, suggestionID uuid.UUID) error
}
