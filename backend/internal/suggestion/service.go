package suggestion

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"

	"tuolino/internal/group"
)

// Service holds the rules for reading and forgetting household suggestions.
type Service struct {
	repo    Repository
	members MemberLookup
}

// NewService returns a service backed by repo and members.
func NewService(repo Repository, members MemberLookup) *Service {
	return &Service{repo: repo, members: members}
}

// ListForGroup returns the MaxSuggestions most recently used item suggestions
// of the group plus every older one with a category, most recently used first.
// Every member may read the household's suggestions.
func (s *Service) ListForGroup(ctx context.Context, actor, groupID uuid.UUID) ([]Suggestion, error) {
	if err := s.requireMember(ctx, actor, groupID); err != nil {
		return nil, err
	}
	suggestions, err := s.repo.ListForGroup(ctx, groupID, MaxSuggestions)
	if err != nil {
		return nil, fmt.Errorf("list suggestions: %w", err)
	}
	return suggestions, nil
}

// Delete forgets a single suggestion from the group's history. Every member may
// forget suggestions. Deleting an unknown or already deleted ID is a no-op.
func (s *Service) Delete(ctx context.Context, actor, groupID, suggestionID uuid.UUID) error {
	if err := s.requireMember(ctx, actor, groupID); err != nil {
		return err
	}
	if err := s.repo.Delete(ctx, groupID, suggestionID); err != nil {
		return fmt.Errorf("delete suggestion: %w", err)
	}
	return nil
}

func (s *Service) requireMember(ctx context.Context, actor, groupID uuid.UUID) error {
	if _, err := s.members.MemberRole(ctx, groupID, actor); err != nil {
		if errors.Is(err, group.ErrNotFound) {
			return ErrGroupNotFound
		}
		return fmt.Errorf("check membership: %w", err)
	}
	return nil
}
