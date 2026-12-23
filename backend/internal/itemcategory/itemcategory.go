// Package itemcategory lets a household assign item names to a category of
// the shop, such as "Eier" to "chilled" (#139). An assignment holds for the
// name in the whole household and is stored in the item history
// (package suggestion), not at the item. For a name without one the client
// computes the category; the server knows nothing about that.
//
// It is a package of its own and not part of suggestion because it needs the
// name and clock rules of package item, which imports suggestion itself; Go
// does not allow import cycles.
package itemcategory

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/group"
	"tuolino/internal/item"
	"tuolino/internal/suggestion"
)

var (
	// ErrGroupNotFound means the group does not exist or the user is not a
	// member. Both look the same to the caller.
	ErrGroupNotFound = errors.New("group not found")
	// ErrInvalidCategory means the category is not one of the fixed set.
	ErrInvalidCategory = errors.New("invalid item category")
)

// Category is a part of the shop. The set is fixed (docs/data-model.md); the
// UI translates the names.
type Category string

const (
	Produce   Category = "produce"
	Bakery    Category = "bakery"
	Meat      Category = "meat"
	Chilled   Category = "chilled"
	Pantry    Category = "pantry"
	Snacks    Category = "snacks"
	Drinks    Category = "drinks"
	Drugstore Category = "drugstore"
	Household Category = "household"
	Frozen    Category = "frozen"
	// Other is an assignment like any other: the household decided that the
	// name belongs nowhere else. It is not the same as no assignment.
	Other Category = "other"
)

// Categories lists every valid category in the order of a walk through the
// shop.
var Categories = []Category{
	Produce, Bakery, Meat, Chilled, Pantry, Snacks, Drinks, Drugstore, Household, Frozen, Other,
}

// Valid reports whether c is one of the categories above.
func (c Category) Valid() bool {
	return slices.Contains(Categories, c)
}

// Assignment puts a name into a category.
type Assignment struct {
	Name string
	// Category is nil to go back to the computed category.
	Category *Category
	// Clock is the clock of the device that made the assignment, as it was
	// sent. The later one wins (item.Accept).
	Clock item.HLC
}

// MemberLookup checks whether a user belongs to a group.
// *group.PostgresRepository satisfies it, like in suggestion.Service.
type MemberLookup interface {
	MemberRole(ctx context.Context, groupID, userID uuid.UUID) (group.Role, error)
}

// Repository stores assignments.
type Repository interface {
	// Set stores the assignment unless one with the same or a later clock is
	// stored, and returns the entry as it is stored afterwards. item.Accept
	// decides who wins and which clock is stored. changed is false if the
	// stored one stays. now is the server time. It returns ErrGroupNotFound
	// if the group is gone.
	Set(ctx context.Context, groupID uuid.UUID, a Assignment, now time.Time) (s suggestion.Suggestion, changed bool, err error)
}

// Publisher tells the members of a group about a stored assignment. It is
// best effort and must not block, like item.Publisher.
type Publisher interface {
	ItemCategoryChanged(ctx context.Context, groupID, actor uuid.UUID, s suggestion.Suggestion)
}
