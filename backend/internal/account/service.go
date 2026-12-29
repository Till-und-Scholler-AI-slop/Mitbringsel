package account

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/google/uuid"

	"tuolino/internal/group"
)

// noPublisher is the Publisher for callers without live connections (tests).
// It does nothing.
type noPublisher struct{}

func (noPublisher) GroupChanged(context.Context, uuid.UUID, uuid.UUID)             {}
func (noPublisher) MemberJoined(context.Context, uuid.UUID, uuid.UUID)             {}
func (noPublisher) MemberRemoved(context.Context, uuid.UUID, uuid.UUID, uuid.UUID) {}
func (noPublisher) GroupDeleted(context.Context, uuid.UUID, uuid.UUID)             {}

// Service deletes accounts. It reuses group.Publisher: the other members of a
// group learn about a leaving owner the same way as about any member who
// leaves, and a deleted group is announced like any deleted group.
type Service struct {
	repo Repository
	pub  group.Publisher
}

// NewService returns a service backed by the given repository. pub is told
// about every change after it is committed; nil means nobody listens.
func NewService(repo Repository, pub group.Publisher) *Service {
	if pub == nil {
		pub = noPublisher{}
	}
	return &Service{repo: repo, pub: pub}
}

// Preview shows what deleting the account would do right now. It takes no
// locks: it is only a view, and Delete checks the state again.
func (s *Service) Preview(ctx context.Context, userID uuid.UUID) (Preview, error) {
	return load(ctx, s.repo, userID, false)
}

// Delete hands the groups the user owns to their successors, deletes the
// groups the user owns alone, and deletes the user, all in one transaction.
// req must match the current groups exactly (see validate), otherwise
// nothing is changed and the error is ErrOutdated or ErrInvalidRequest.
// ErrNotFound means the user does not exist (any more).
func (s *Service) Delete(ctx context.Context, userID uuid.UUID, req Request) error {
	var plan Preview
	err := s.repo.InTx(ctx, func(tx Repository) error {
		if err := tx.LockUser(ctx, userID); err != nil {
			return fmt.Errorf("lock user: %w", err)
		}

		// With the group rows locked, nobody can join, leave or change
		// roles in these groups until the transaction ends, so what
		// validate sees is what gets changed.
		var err error
		plan, err = load(ctx, tx, userID, true)
		if err != nil {
			return err
		}
		successors, err := validate(userID, plan, req)
		if err != nil {
			return err
		}

		// The last locks, in the order everybody keeps ("Sperrreihenfolge"
		// in docs/data-model.md). Everything below only touches rows that
		// are locked by now, and the user's entries in the activity, their
		// invites and their sessions. Those need no lock of their own (#570):
		// whoever else deletes many of the entries or invites locks the
		// group first, which we hold, and the cleanup jobs never wait for a
		// row.
		var deleteGroupIDs []uuid.UUID
		for _, g := range plan.Deletions {
			deleteGroupIDs = append(deleteGroupIDs, g.Group.ID)
		}
		if err := tx.LockContent(ctx, userID, deleteGroupIDs); err != nil {
			return err
		}

		for _, t := range plan.Transfers {
			// Remove first, then promote: the partial unique index
			// group_members_one_owner_idx allows one owner per group and
			// checks after every single row, so two owners at the same
			// moment would be rejected.
			if err := tx.RemoveMember(ctx, t.Group.ID, userID); err != nil {
				return fmt.Errorf("remove owner from group: %w", err)
			}
			if err := tx.SetRole(ctx, t.Group.ID, successors[t.Group.ID], group.RoleOwner); err != nil {
				return fmt.Errorf("promote successor: %w", err)
			}
		}
		// Lists, items, invites, activity and members go with the group
		// (ON DELETE CASCADE).
		for _, g := range plan.Deletions {
			if err := tx.DeleteGroup(ctx, g.Group.ID); err != nil {
				return fmt.Errorf("delete group: %w", err)
			}
		}
		// The items forget the user and their recipes in one statement of
		// their own, although the foreign keys would do it below: those
		// change created_by, updated_by, checked_by and recipe_id of an
		// item one after the other, and PostgreSQL checks all foreign keys
		// of a row that changes a second time in one transaction. Such a
		// check locks the item's list and other users, who may be waiting
		// for us, and it fails if the recipe is gone already.
		if err := tx.DetachItems(ctx, userID); err != nil {
			return fmt.Errorf("detach items: %w", err)
		}
		// The recipes, with other people's saves of them.
		if err := tx.DeleteRecipes(ctx, userID); err != nil {
			return fmt.Errorf("delete recipes: %w", err)
		}
		// Sessions, the memberships of the groups the user leaves and the
		// user's own saves go with the user; authors become NULL.
		if err := tx.DeleteUser(ctx, userID); err != nil {
			return fmt.Errorf("delete user: %w", err)
		}
		return nil
	})
	if err != nil {
		return err
	}

	// Only after the commit: a rolled-back deletion must not tell anyone.
	// The user is the actor, like when someone leaves a group.
	for _, t := range plan.Transfers {
		s.pub.MemberRemoved(ctx, t.Group.ID, userID, userID)
	}
	for _, l := range plan.Leaves {
		s.pub.MemberRemoved(ctx, l.Group.ID, userID, userID)
	}
	for _, g := range plan.Deletions {
		s.pub.GroupDeleted(ctx, g.Group.ID, userID)
	}
	// Counts only: no IDs, names or addresses in the log.
	slog.Info("account deleted",
		"transferred", len(plan.Transfers), "deleted", len(plan.Deletions), "left", len(plan.Leaves))
	return nil
}

// load reads the user's groups and sorts them with classify. With lock the
// group rows stay locked until the transaction ends. Without lock (the
// preview) it also counts the lists; Delete does not need them, and the
// query would only prolong the locks.
func load(ctx context.Context, repo Repository, userID uuid.UUID, lock bool) (Preview, error) {
	memberships, err := repo.Memberships(ctx, userID, lock)
	if err != nil {
		return Preview{}, fmt.Errorf("list memberships: %w", err)
	}

	// Only the groups the user owns need members (and list counts).
	var owned []uuid.UUID
	for _, m := range memberships {
		if m.Role == group.RoleOwner {
			owned = append(owned, m.Group.ID)
		}
	}
	var (
		members map[uuid.UUID][]group.Member
		counts  map[uuid.UUID]int
	)
	if len(owned) > 0 {
		if members, err = repo.Members(ctx, owned); err != nil {
			return Preview{}, fmt.Errorf("list members: %w", err)
		}
		if !lock {
			if counts, err = repo.ListCounts(ctx, owned); err != nil {
				return Preview{}, fmt.Errorf("count lists: %w", err)
			}
		}
	}
	return classify(userID, memberships, members, counts), nil
}
