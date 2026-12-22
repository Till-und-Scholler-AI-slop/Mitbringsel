// Package suggestion holds the household item history domain used for
// autocomplete suggestions (ADR 0013). Item creations and quantity/unit edits
// update the table inside their own transactions via RecordIn and
// UpdateQuantityIn.
package suggestion

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/group"
)

// MaxSuggestions caps how many history entries GET /groups/{groupId}/suggestions
// returns per household, ordered by most recently used.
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

// MemberLookup checks whether a user belongs to a group. *group.PostgresRepository
// satisfies it, like in list.Service and activity.Service.
type MemberLookup interface {
	MemberRole(ctx context.Context, groupID, userID uuid.UUID) (group.Role, error)
}

// Repository reads and deletes household item suggestions. Writes happen inside
// the item domain's transaction via RecordIn and UpdateQuantityIn.
type Repository interface {
	// ListForGroup returns at most limit suggestions of the group, most
	// recently used first.
	ListForGroup(ctx context.Context, groupID uuid.UUID, limit int) ([]Suggestion, error)
	// Delete removes a single suggestion of the group. Deleting an unknown ID
	// is a no-op.
	Delete(ctx context.Context, groupID, suggestionID uuid.UUID) error
}
