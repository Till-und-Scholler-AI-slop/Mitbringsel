package list

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"tuolino/internal/activity"
	"tuolino/internal/group"
)

// Publisher tells the members of a group about a list change once it is
// stored. It is best effort: it must not block and has no error to return,
// because the change is stored either way. ctx is the request's and may be
// cancelled at any moment, so an implementation must not depend on it staying
// alive (use context.WithoutCancel for work that outlives the request).
type Publisher interface {
	// ListChanged gets the list as stored after a create, update, archive
	// or unarchive.
	ListChanged(ctx context.Context, actor uuid.UUID, l List)
	// ListDeleted gets the list as it was before the deletion; ID and
	// GroupID are what matters.
	ListDeleted(ctx context.Context, actor uuid.UUID, l List)
	// ActivityCreated announces an activity entry written in the same
	// transaction as the list change.
	ActivityCreated(ctx context.Context, entry activity.Entry)
}

// noPublisher is the Publisher for callers without live connections (the
// seed command, tests). It does nothing.
type noPublisher struct{}

func (noPublisher) ListChanged(context.Context, uuid.UUID, List)    {}
func (noPublisher) ListDeleted(context.Context, uuid.UUID, List)    {}
func (noPublisher) ActivityCreated(context.Context, activity.Entry) {}

// Service holds the rules for lists. Every method takes the acting user
// (actor) and checks what they may do, so a handler cannot forget it.
//
// Every member may create, rename and archive lists. Deleting also removes
// all items, so only the owner and admins may do it.
type Service struct {
	repo    Repository
	members MemberLookup
	pub     Publisher
	now     func() time.Time
}

// NewService returns a service backed by the given repository. members is
// usually the group repository. pub is told about every change after it is
// stored; nil means nobody listens.
func NewService(repo Repository, members MemberLookup, pub Publisher) *Service {
	if pub == nil {
		pub = noPublisher{}
	}
	return &Service{repo: repo, members: members, pub: pub, now: time.Now}
}

// Create adds a list to the group. An empty icon means DefaultIcon.
func (s *Service) Create(ctx context.Context, actor, groupID uuid.UUID, name string, icon Icon) (List, error) {
	// Membership first: an outsider must not learn anything about the
	// rules, not even that the name was invalid.
	if _, err := s.roleIn(ctx, groupID, actor); err != nil {
		return List{}, err
	}
	name, err := normalizeName(name)
	if err != nil {
		return List{}, err
	}
	icon, err = checkIcon(icon, DefaultIcon)
	if err != nil {
		return List{}, err
	}
	// Two requests at the same moment can both pass this check and exceed
	// the limit by one. The limit only keeps the table small, so that is
	// not worth a lock (like group.MaxOwnedGroups).
	count, err := s.repo.CountForGroup(ctx, groupID)
	if err != nil {
		return List{}, fmt.Errorf("count lists: %w", err)
	}
	if count >= MaxListsPerGroup {
		return List{}, ErrTooManyLists
	}
	l, entry, err := s.writeWithActivity(ctx, actor, groupID, func(tx Repository) (List, *activity.NewEntry, error) {
		created, err := tx.Create(ctx, groupID, name, icon)
		if err != nil {
			return List{}, nil, fmt.Errorf("create list: %w", err)
		}
		listName := created.Name
		return created, &activity.NewEntry{
			GroupID:  created.GroupID,
			ListID:   created.ID,
			Kind:     activity.KindListCreated,
			ListName: &listName,
		}, nil
	})
	if err != nil {
		return List{}, err
	}
	s.pub.ListChanged(ctx, actor, l)
	if entry != nil {
		s.pub.ActivityCreated(ctx, *entry)
	}
	return l, nil
}

// ListForGroup returns the group's lists, oldest first. Archived lists are
// only included if includeArchived is true.
func (s *Service) ListForGroup(ctx context.Context, actor, groupID uuid.UUID, includeArchived bool) ([]List, error) {
	if _, err := s.roleIn(ctx, groupID, actor); err != nil {
		return nil, err
	}
	lists, err := s.repo.ListForGroup(ctx, groupID, includeArchived)
	if err != nil {
		return nil, fmt.Errorf("list lists: %w", err)
	}
	return lists, nil
}

// Get returns one list.
func (s *Service) Get(ctx context.Context, actor, listID uuid.UUID) (List, error) {
	l, _, err := s.find(ctx, actor, listID)
	return l, err
}

// Update changes the name and icon of a list. An empty icon keeps the
// current one. Giving it the values it has already changes nothing: no
// write, no new serverSeq, no event.
func (s *Service) Update(ctx context.Context, actor, listID uuid.UUID, name string, icon Icon) (List, error) {
	current, _, err := s.find(ctx, actor, listID)
	if err != nil {
		return List{}, err
	}
	name, err = normalizeName(name)
	if err != nil {
		return List{}, err
	}
	icon, err = checkIcon(icon, current.Icon)
	if err != nil {
		return List{}, err
	}
	// The check reads the list before writing, so an update that races with
	// another one may skip or repeat a write. That is fine: the request
	// counts as executed at the moment of the read.
	if current.Name == name && current.Icon == icon {
		return current, nil
	}
	// Icon-only changes are not recorded in the household activity feed.
	if current.Name == name {
		l, err := s.repo.Update(ctx, listID, name, icon)
		if err != nil {
			return List{}, fmt.Errorf("update list: %w", err)
		}
		s.pub.ListChanged(ctx, actor, l)
		return l, nil
	}
	l, entry, err := s.writeWithActivity(ctx, actor, current.GroupID, func(tx Repository) (List, *activity.NewEntry, error) {
		updated, err := tx.Update(ctx, listID, name, icon)
		if err != nil {
			return List{}, nil, fmt.Errorf("update list: %w", err)
		}
		oldName := current.Name
		newName := updated.Name
		return updated, &activity.NewEntry{
			GroupID:  updated.GroupID,
			ListID:   updated.ID,
			Kind:     activity.KindListRenamed,
			ListName: &newName,
			Detail:   &activity.Detail{FromName: &oldName},
		}, nil
	})
	if err != nil {
		return List{}, err
	}
	s.pub.ListChanged(ctx, actor, l)
	if entry != nil {
		s.pub.ActivityCreated(ctx, *entry)
	}
	return l, nil
}

// Archive hides a list from the normal view without deleting it.
func (s *Service) Archive(ctx context.Context, actor, listID uuid.UUID) (List, error) {
	return s.setArchived(ctx, actor, listID, true)
}

// Unarchive brings an archived list back.
func (s *Service) Unarchive(ctx context.Context, actor, listID uuid.UUID) (List, error) {
	return s.setArchived(ctx, actor, listID, false)
}

// setArchived does nothing if the list is in the wanted state already (the
// read-then-write caveat of Update applies).
func (s *Service) setArchived(ctx context.Context, actor, listID uuid.UUID, archived bool) (List, error) {
	current, _, err := s.find(ctx, actor, listID)
	if err != nil {
		return List{}, err
	}
	if current.Archived() == archived {
		return current, nil
	}
	kind := activity.KindListUnarchived
	if archived {
		kind = activity.KindListArchived
	}
	l, entry, err := s.writeWithActivity(ctx, actor, current.GroupID, func(tx Repository) (List, *activity.NewEntry, error) {
		updated, didChange, err := tx.SetArchived(ctx, listID, archived)
		if err != nil {
			return List{}, nil, fmt.Errorf("set list archived: %w", err)
		}
		if !didChange {
			return updated, nil, nil
		}
		listName := updated.Name
		return updated, &activity.NewEntry{
			GroupID:  updated.GroupID,
			ListID:   updated.ID,
			Kind:     kind,
			ListName: &listName,
		}, nil
	})
	if err != nil {
		return List{}, err
	}
	if entry == nil {
		return l, nil
	}
	s.pub.ListChanged(ctx, actor, l)
	s.pub.ActivityCreated(ctx, *entry)
	return l, nil
}

// Delete removes a list and all its items. Only the owner and admins of the
// group may do this.
func (s *Service) Delete(ctx context.Context, actor, listID uuid.UUID) error {
	l, role, err := s.find(ctx, actor, listID)
	if err != nil {
		return err
	}
	if role != group.RoleOwner && role != group.RoleAdmin {
		return ErrForbidden
	}
	deleted, entry, err := s.writeWithActivity(ctx, actor, l.GroupID, func(tx Repository) (List, *activity.NewEntry, error) {
		// Two deletes at once: the second finds no row and returns ErrNotFound
		// from the repository, so only the first one records and publishes.
		// Using the name returned by DELETE reflects any concurrent rename.
		deletedName, err := tx.Delete(ctx, listID)
		if err != nil {
			return List{}, nil, fmt.Errorf("delete list: %w", err)
		}
		l.Name = deletedName
		return l, &activity.NewEntry{
			GroupID:  l.GroupID,
			ListID:   l.ID,
			Kind:     activity.KindListDeleted,
			ListName: &deletedName,
		}, nil
	})
	if err != nil {
		return err
	}
	// The items go with the list without an event of their own: clients
	// drop them together with the list.
	s.pub.ListDeleted(ctx, actor, deleted)
	if entry != nil {
		s.pub.ActivityCreated(ctx, *entry)
	}
	return nil
}

// writeWithActivity runs the write closure inside a transaction and records the
// activity entry it returns in the same transaction, filling in ActorID and
// CreatedAt. A nil NewEntry means nothing changed and skips recording; the
// returned Entry is then nil as well so the caller knows not to publish events.
// It returns ErrNotFound if the group or the actor's account was deleted since
// the caller checked them.
func (s *Service) writeWithActivity(
	ctx context.Context,
	actor, groupID uuid.UUID,
	write func(tx Repository) (List, *activity.NewEntry, error),
) (List, *activity.Entry, error) {
	var (
		l     List
		entry *activity.Entry
	)
	if err := s.repo.InTx(ctx, func(tx Repository) error {
		// Before any lock on a list, see Repository.KeepGroup.
		if err := tx.KeepGroup(ctx, actor, groupID); err != nil {
			return fmt.Errorf("keep group: %w", err)
		}
		written, newEntry, err := write(tx)
		if err != nil {
			return err
		}
		l = written
		if newEntry == nil {
			return nil
		}
		newEntry.ActorID = &actor
		newEntry.CreatedAt = s.now().UTC()
		recorded, err := tx.RecordActivity(ctx, *newEntry)
		if err != nil {
			return fmt.Errorf("record activity: %w", err)
		}
		entry = &recorded
		return nil
	}); err != nil {
		return List{}, nil, err
	}
	return l, entry, nil
}

// find loads a list and the actor's role in its group. It returns
// ErrNotFound if the list does not exist or the actor is not a member.
func (s *Service) find(ctx context.Context, actor, listID uuid.UUID) (List, group.Role, error) {
	l, err := s.repo.Get(ctx, listID)
	if errors.Is(err, ErrNotFound) {
		return List{}, "", ErrNotFound
	}
	if err != nil {
		return List{}, "", fmt.Errorf("get list: %w", err)
	}
	role, err := s.roleIn(ctx, l.GroupID, actor)
	if err != nil {
		return List{}, "", err
	}
	return l, role, nil
}

// roleIn returns the user's role in the group, or ErrNotFound if they are
// not a member (or the group does not exist).
func (s *Service) roleIn(ctx context.Context, groupID, userID uuid.UUID) (group.Role, error) {
	role, err := s.members.MemberRole(ctx, groupID, userID)
	if errors.Is(err, group.ErrNotFound) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("get member role: %w", err)
	}
	return role, nil
}

// normalizeName trims the name and checks its length in characters. It refuses
// the NUL character, which PostgreSQL cannot store (see item.NormalizeName).
func normalizeName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", fmt.Errorf("%w: name is empty", ErrInvalidName)
	}
	if strings.ContainsRune(name, 0) {
		return "", fmt.Errorf("%w: name has a NUL character", ErrInvalidName)
	}
	if utf8.RuneCountInString(name) > MaxNameLength {
		return "", fmt.Errorf("%w: name is longer than %d characters", ErrInvalidName, MaxNameLength)
	}
	return name, nil
}

// checkIcon returns fallback for an empty icon and ErrInvalidIcon for one
// that is not in the set.
func checkIcon(icon, fallback Icon) (Icon, error) {
	if icon == "" {
		return fallback, nil
	}
	if !icon.Valid() {
		return "", fmt.Errorf("%w: %q", ErrInvalidIcon, icon)
	}
	return icon, nil
}
