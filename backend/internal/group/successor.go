package group

import (
	"bytes"

	"github.com/google/uuid"
)

// SuggestSuccessor picks who should take over the group from owner: the
// admin who joined first, otherwise the member who joined first. Ties on
// JoinedAt go to the smaller user ID, so the result is stable. ok is false
// if nobody but the owner is in the group.
func SuggestSuccessor(members []Member, owner uuid.UUID) (best Member, ok bool) {
	for _, m := range members {
		if m.UserID == owner {
			continue
		}
		if !ok || successorBefore(m, best) {
			best, ok = m, true
		}
	}
	return best, ok
}

// successorBefore reports whether a is a better successor than b.
func successorBefore(a, b Member) bool {
	// Admins come before plain members.
	if aAdmin, bAdmin := a.Role == RoleAdmin, b.Role == RoleAdmin; aAdmin != bAdmin {
		return aAdmin
	}
	if !a.JoinedAt.Equal(b.JoinedAt) {
		return a.JoinedAt.Before(b.JoinedAt)
	}
	// uuid.UUID is a byte array; comparing the bytes gives a fixed order.
	return bytes.Compare(a.UserID[:], b.UserID[:]) < 0
}
