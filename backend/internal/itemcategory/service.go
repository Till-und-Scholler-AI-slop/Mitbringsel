package itemcategory

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/group"
	"tuolino/internal/item"
	"tuolino/internal/suggestion"
)

// Service holds the rules for assigning categories.
type Service struct {
	repo    Repository
	members MemberLookup
	pub     Publisher
	// now is the server time; tests replace it.
	now func() time.Time
}

// NewService returns a service backed by repo and members. pub is told about
// every assignment after it is committed; nil means nobody listens.
func NewService(repo Repository, members MemberLookup, pub Publisher) *Service {
	if pub == nil {
		pub = noPublisher{}
	}
	return &Service{repo: repo, members: members, pub: pub, now: time.Now}
}

// Set assigns a name to a category for the whole household and returns the
// suggestion of that name as it is stored afterwards. Every member may do
// this. An assignment that is not later than the stored one changes nothing
// and is no error: the stored state comes back, and nobody is told.
func (s *Service) Set(ctx context.Context, actor, groupID uuid.UUID, a Assignment) (suggestion.Suggestion, error) {
	// Access first: an outsider must not learn anything about the rules.
	if _, err := s.members.MemberRole(ctx, groupID, actor); err != nil {
		if errors.Is(err, group.ErrNotFound) {
			return suggestion.Suggestion{}, ErrGroupNotFound
		}
		return suggestion.Suggestion{}, fmt.Errorf("check membership: %w", err)
	}

	var err error
	if a.Name, err = item.NormalizeName(a.Name); err != nil {
		return suggestion.Suggestion{}, err
	}
	if a.Category != nil && !a.Category.Valid() {
		return suggestion.Suggestion{}, fmt.Errorf("%w: %q", ErrInvalidCategory, *a.Category)
	}
	now := s.now()
	if a.Clock, err = item.LimitSkew(a.Clock, now); err != nil {
		return suggestion.Suggestion{}, err
	}

	stored, changed, err := s.repo.Set(ctx, groupID, a, now)
	if err != nil {
		return suggestion.Suggestion{}, fmt.Errorf("set item category: %w", err)
	}
	if changed {
		s.pub.ItemCategoryChanged(ctx, groupID, actor, stored)
	}
	return stored, nil
}

// noPublisher drops every event; NewService uses it for a nil Publisher.
type noPublisher struct{}

func (noPublisher) ItemCategoryChanged(context.Context, uuid.UUID, uuid.UUID, suggestion.Suggestion) {
}
