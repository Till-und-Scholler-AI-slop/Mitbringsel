package httpapi

import (
	"context"
	"log/slog"

	"github.com/google/uuid"

	"tuolino/internal/user"
)

// UserBroadcaster tells the groups of a user about changes to the user. A
// user belongs to no single group, so unlike Broadcaster it first looks up
// the groups and then sends to each room.
type UserBroadcaster struct {
	groups      GroupIDLister
	broadcaster *Broadcaster
}

// NewUserBroadcaster returns a UserBroadcaster that finds the groups with
// groups and sends through b.
func NewUserBroadcaster(groups GroupIDLister, b *Broadcaster) *UserBroadcaster {
	return &UserBroadcaster{groups: groups, broadcaster: b}
}

var _ user.Publisher = (*UserBroadcaster)(nil)

// DisplayNameChanged sends groupChanged to every group of the user, with the
// user as actor: the members reload the groups and with them the name, and
// the user's other devices see their own ID and reload their profile. Like
// every event it is best effort; if the groups cannot be listed, clients
// still catch up on their next reload.
func (u *UserBroadcaster) DisplayNameChanged(ctx context.Context, userID uuid.UUID) {
	// The name is stored already; a client that hangs up now must not
	// cancel the lookup for everyone else.
	groupIDs, err := u.groups.GroupIDs(context.WithoutCancel(ctx), userID)
	if err != nil {
		slog.ErrorContext(ctx, "websocket: list groups for display name change", "user", userID, "error", err)
		return
	}
	for _, groupID := range groupIDs {
		u.broadcaster.GroupChanged(ctx, groupID, userID)
	}
}
