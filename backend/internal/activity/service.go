package activity

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/group"
)

// Service holds the rules for reading and cleaning up household activity.
type Service struct {
	repo    Repository
	members MemberLookup
	// now is the server time; tests replace it.
	now func() time.Time
}

// NewService returns a service backed by repo and members.
func NewService(repo Repository, members MemberLookup) *Service {
	return &Service{repo: repo, members: members, now: time.Now}
}

// ListForGroup returns one page of activity entries for the group, newest
// first. Every member sees the full household activity, including entries
// from before they joined and from archived lists. limit == 0 uses DefaultLimit.
func (s *Service) ListForGroup(ctx context.Context, actor, groupID uuid.UUID, before string, limit int) (Page, error) {
	// Membership first: an outsider must not learn anything about the rules.
	if _, err := s.members.MemberRole(ctx, groupID, actor); err != nil {
		if errors.Is(err, group.ErrNotFound) {
			return Page{}, ErrGroupNotFound
		}
		return Page{}, fmt.Errorf("check membership: %w", err)
	}

	if limit == 0 {
		limit = DefaultLimit
	}
	if limit < 0 || limit > MaxLimit {
		return Page{}, fmt.Errorf("%w: must be between 1 and %d", ErrInvalidLimit, MaxLimit)
	}

	var cursor *Cursor
	if before != "" {
		c, err := DecodeCursor(before)
		if err != nil {
			return Page{}, err
		}
		cursor = &c
	}

	// Ask for one extra row to know whether another page exists without a
	// second query or an empty follow-up request from the client.
	rows, err := s.repo.ListForGroup(ctx, groupID, cursor, limit+1)
	if err != nil {
		return Page{}, fmt.Errorf("list activity: %w", err)
	}

	var nextCursor string
	if len(rows) > limit {
		rows = rows[:limit]
		last := rows[len(rows)-1]
		nextCursor = Cursor{CreatedAt: last.CreatedAt, ID: last.ID}.Encode()
	}

	return Page{Entries: rows, NextCursor: nextCursor}, nil
}

// DeleteOld removes activity entries older than Retention. The cleanup job
// calls it.
func (s *Service) DeleteOld(ctx context.Context) (int64, error) {
	deleted, err := s.repo.DeleteOlderThan(ctx, s.now().Add(-Retention))
	if err != nil {
		return 0, fmt.Errorf("delete old activity: %w", err)
	}
	return deleted, nil
}
