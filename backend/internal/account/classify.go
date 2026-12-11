package account

import (
	"github.com/google/uuid"

	"tuolino/internal/group"
)

// classify sorts the user's groups into the three kinds of the preview. The
// preview and the deletion both use it, so they cannot disagree. Pending
// invites are not members, so they do not turn a solo group into a transfer.
func classify(userID uuid.UUID, memberships []group.Membership,
	members map[uuid.UUID][]group.Member, listCounts map[uuid.UUID]int,
) Preview {
	// Empty slices, not nil ones: they become [] in JSON, not null.
	p := Preview{
		Transfers: []Transfer{},
		Deletions: []SoloGroup{},
		Leaves:    []Leave{},
	}
	for _, m := range memberships {
		if m.Role != group.RoleOwner {
			p.Leaves = append(p.Leaves, Leave{Group: m.Group, Role: m.Role})
			continue
		}

		var others []group.Member
		for _, member := range members[m.Group.ID] {
			if member.UserID != userID {
				others = append(others, member)
			}
		}
		// A map lookup of a missing key gives the zero value, so a group
		// without lists counts 0.
		count := listCounts[m.Group.ID]

		suggested, ok := group.SuggestSuccessor(others, userID)
		if !ok {
			p.Deletions = append(p.Deletions, SoloGroup{Group: m.Group, ListCount: count})
			continue
		}
		p.Transfers = append(p.Transfers, Transfer{
			Group:     m.Group,
			ListCount: count,
			Members:   others,
			Suggested: suggested.UserID,
		})
	}
	return p
}

// validate checks the request against the current preview. Contradictions in
// the request itself are ErrInvalidRequest; anything that a change by someone
// else explains is ErrOutdated. It returns the successor for each group that
// is handed over, keyed by group ID.
func validate(userID uuid.UUID, p Preview, req Request) (map[uuid.UUID]uuid.UUID, error) {
	// A set is a map to struct{}: the empty struct takes no memory, only the
	// keys count.
	deleting := make(map[uuid.UUID]struct{}, len(req.DeleteGroupIDs))
	for _, id := range req.DeleteGroupIDs {
		// A missing or null ID decodes to uuid.Nil (the zero value), which
		// is a malformed request, not a change made by someone else.
		if id == uuid.Nil {
			return nil, ErrInvalidRequest
		}
		if _, dup := deleting[id]; dup {
			return nil, ErrInvalidRequest
		}
		deleting[id] = struct{}{}
	}

	successors := make(map[uuid.UUID]uuid.UUID, len(req.Successors))
	for _, s := range req.Successors {
		if s.GroupID == uuid.Nil || s.UserID == uuid.Nil {
			return nil, ErrInvalidRequest
		}
		if _, dup := successors[s.GroupID]; dup {
			return nil, ErrInvalidRequest
		}
		if _, both := deleting[s.GroupID]; both {
			return nil, ErrInvalidRequest
		}
		if s.UserID == userID {
			return nil, ErrInvalidRequest
		}
		successors[s.GroupID] = s.UserID
	}

	// From here on, the request makes sense on its own; it may still not
	// match the groups as they are now.
	if len(successors) != len(p.Transfers) {
		return nil, ErrOutdated
	}
	for _, t := range p.Transfers {
		successor, ok := successors[t.Group.ID]
		if !ok || !hasMember(t.Members, successor) {
			return nil, ErrOutdated
		}
	}

	if len(deleting) != len(p.Deletions) {
		return nil, ErrOutdated
	}
	for _, g := range p.Deletions {
		if _, ok := deleting[g.Group.ID]; !ok {
			return nil, ErrOutdated
		}
	}
	return successors, nil
}

func hasMember(members []group.Member, userID uuid.UUID) bool {
	for _, m := range members {
		if m.UserID == userID {
			return true
		}
	}
	return false
}
