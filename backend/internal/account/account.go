// Package account holds account deletion: handing groups to successors,
// deleting groups the user owns alone, and deleting the user, in one
// transaction.
package account

import (
	"context"
	"errors"

	"github.com/google/uuid"

	"tuolino/internal/group"
)

var (
	// ErrOutdated means the request does not match the current groups any
	// more (a successor left, someone joined a solo group, a group came or
	// went).
	ErrOutdated = errors.New("account deletion is out of date")
	// ErrInvalidRequest means the request contradicts itself (duplicate
	// group, successor is the user, a group both handed over and deleted).
	ErrInvalidRequest = errors.New("invalid account deletion request")
	// ErrNotFound means the user does not exist (deleted meanwhile).
	ErrNotFound = errors.New("user not found")
)

// Transfer is a group the user owns together with other members. Someone
// else has to take it over.
type Transfer struct {
	Group     group.Group
	ListCount int
	// Members are the group's members without the user.
	Members []group.Member
	// Suggested is the user ID group.SuggestSuccessor picked from Members.
	Suggested uuid.UUID
}

// SoloGroup is a group the user owns alone. It is deleted with the account.
type SoloGroup struct {
	Group     group.Group
	ListCount int
}

// Leave is a group where the user is admin or member. The user just leaves.
type Leave struct {
	Group group.Group
	Role  group.Role
}

// Preview is what deleting the account would do to the user's groups.
type Preview struct {
	Transfers []Transfer
	Deletions []SoloGroup
	Leaves    []Leave
}

// Successor names who takes over one group.
type Successor struct {
	GroupID uuid.UUID
	UserID  uuid.UUID
}

// Request is the user's choice: a successor for every transfer and the
// groups to delete. Delete checks it against the current Preview.
type Request struct {
	Successors     []Successor
	DeleteGroupIDs []uuid.UUID
}

// Repository stores what account deletion changes. Like group.Repository it
// lives here, at the consumer, so the service can be tested with a fake.
type Repository interface {
	// InTx runs fn with a repository whose methods all share one database
	// transaction. If fn returns an error, nothing fn did is stored.
	InTx(ctx context.Context, fn func(tx Repository) error) error

	// LockUser locks the user row until the transaction ends, so two
	// deletions of one account run one after the other. It returns
	// ErrNotFound if the user is gone. Only meaningful inside InTx.
	LockUser(ctx context.Context, userID uuid.UUID) error
	// Memberships returns the user's groups with their role. With lock the
	// group rows are locked until the transaction ends (only meaningful
	// inside InTx), together with those of groups the user has left but in
	// which the activity or an invite still names them. That needs the lock
	// of LockUser.
	Memberships(ctx context.Context, userID uuid.UUID, lock bool) ([]group.Membership, error)
	// Members returns the members of the given groups, keyed by group ID.
	Members(ctx context.Context, groupIDs []uuid.UUID) (map[uuid.UUID][]group.Member, error)
	// ListCounts returns how many lists each group has, archived ones
	// included. Groups without lists are missing from the map.
	ListCounts(ctx context.Context, groupIDs []uuid.UUID) (map[uuid.UUID]int, error)
	// LockContent locks the lists whose activity names the user, and the
	// recipes, items and saves the deletion changes: the user's recipes,
	// then all items the user or one of these recipes appears in, together
	// with those of the groups in deleteGroupIDs, and last the saves. It
	// needs the locks of LockUser and Memberships.
	LockContent(ctx context.Context, userID uuid.UUID, deleteGroupIDs []uuid.UUID) error
	RemoveMember(ctx context.Context, groupID, userID uuid.UUID) error
	SetRole(ctx context.Context, groupID, userID uuid.UUID, role group.Role) error
	DeleteGroup(ctx context.Context, groupID uuid.UUID) error
	// DetachItems removes the user and their recipes from all items. The
	// items stay. It needs the locks of LockContent.
	DetachItems(ctx context.Context, userID uuid.UUID) error
	// DeleteRecipes deletes all recipes the user wrote. Having none is no
	// error.
	DeleteRecipes(ctx context.Context, userID uuid.UUID) error
	// DeleteUser comes last, after DetachItems and DeleteRecipes.
	DeleteUser(ctx context.Context, userID uuid.UUID) error
}
