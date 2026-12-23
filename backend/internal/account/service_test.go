package account

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"testing"

	"github.com/google/uuid"

	"tuolino/internal/group"
)

var errRepo = errors.New("repository failure")

// fakeRepo holds a fixed set of groups and records every write as a string,
// in order, so tests can check what happened and in which sequence.
type fakeRepo struct {
	userExists  bool
	memberships []group.Membership
	members     map[uuid.UUID][]group.Member
	counts      map[uuid.UUID]int

	// failOn makes the write with this description fail.
	failOn string
	// locked records the lock argument of Memberships.
	locked []bool
	calls  []string
	// inTx is true while fn of InTx runs.
	inTx bool
	// failCommit makes InTx fail after fn succeeded, like a failed COMMIT.
	failCommit bool
	// countCalls counts ListCounts calls: Delete does not need them.
	countCalls int
}

func (r *fakeRepo) InTx(_ context.Context, fn func(tx Repository) error) error {
	r.inTx = true
	defer func() { r.inTx = false }()
	if err := fn(r); err != nil {
		return err
	}
	if r.failCommit {
		return errRepo
	}
	return nil
}

func (r *fakeRepo) LockUser(context.Context, uuid.UUID) error {
	if !r.inTx {
		return errors.New("LockUser outside a transaction")
	}
	if !r.userExists {
		return ErrNotFound
	}
	r.calls = append(r.calls, "lock user")
	return nil
}

func (r *fakeRepo) Memberships(_ context.Context, _ uuid.UUID, lock bool) ([]group.Membership, error) {
	r.locked = append(r.locked, lock)
	return r.memberships, nil
}

func (r *fakeRepo) Members(context.Context, []uuid.UUID) (map[uuid.UUID][]group.Member, error) {
	return r.members, nil
}

func (r *fakeRepo) ListCounts(context.Context, []uuid.UUID) (map[uuid.UUID]int, error) {
	r.countCalls++
	return r.counts, nil
}

func (r *fakeRepo) write(desc string) error {
	if !r.inTx {
		return errors.New("write outside a transaction: " + desc)
	}
	if r.failOn == desc {
		return errRepo
	}
	r.calls = append(r.calls, desc)
	return nil
}

func (r *fakeRepo) RemoveMember(_ context.Context, groupID, userID uuid.UUID) error {
	return r.write(fmt.Sprintf("remove %s from %s", short(userID), short(groupID)))
}

func (r *fakeRepo) SetRole(_ context.Context, groupID, userID uuid.UUID, role group.Role) error {
	return r.write(fmt.Sprintf("set %s %s in %s", short(userID), role, short(groupID)))
}

func (r *fakeRepo) DeleteGroup(_ context.Context, groupID uuid.UUID) error {
	return r.write("delete group " + short(groupID))
}

func (r *fakeRepo) LockContent(_ context.Context, _ uuid.UUID, deleteGroupIDs []uuid.UUID) error {
	desc := "lock content"
	for _, id := range deleteGroupIDs {
		desc += " " + short(id)
	}
	return r.write(desc)
}

func (r *fakeRepo) DetachItems(_ context.Context, userID uuid.UUID) error {
	return r.write("detach items of " + short(userID))
}

func (r *fakeRepo) DeleteRecipes(_ context.Context, userID uuid.UUID) error {
	return r.write("delete recipes of " + short(userID))
}

func (r *fakeRepo) DeleteUser(_ context.Context, userID uuid.UUID) error {
	return r.write("delete user " + short(userID))
}

// short is the last four hex digits of an ID, enough to tell the fixtures
// apart in a message.
func short(id uuid.UUID) string { return id.String()[len(id.String())-4:] }

// fakePublisher records events in order. If repo is set, an event published
// while its transaction is still open is marked, so a test comparing events
// fails: events must only follow the commit.
type fakePublisher struct {
	events []string
	repo   *fakeRepo
}

func (p *fakePublisher) record(event string) {
	if p.repo != nil && p.repo.inTx {
		event = "IN TRANSACTION: " + event
	}
	p.events = append(p.events, event)
}

func (p *fakePublisher) GroupChanged(_ context.Context, g, a uuid.UUID) {
	p.record(fmt.Sprintf("changed %s by %s", short(g), short(a)))
}

func (p *fakePublisher) MemberJoined(_ context.Context, g, u uuid.UUID) {
	p.record(fmt.Sprintf("joined %s %s", short(g), short(u)))
}

func (p *fakePublisher) MemberRemoved(_ context.Context, g, actor, u uuid.UUID) {
	p.record(fmt.Sprintf("removed %s by %s user %s", short(g), short(actor), short(u)))
}

func (p *fakePublisher) GroupDeleted(_ context.Context, g, a uuid.UUID) {
	p.record(fmt.Sprintf("deleted %s by %s", short(g), short(a)))
}

// newFakeFixture has: WG (owner, with Ben and Cloé), Solo (owner alone) and
// Gast (plain member).
func newFakeFixture() *fakeRepo {
	return &fakeRepo{
		userExists: true,
		memberships: []group.Membership{
			{Group: grp(wgID, "WG"), Role: group.RoleOwner},
			{Group: grp(soloID, "Solo"), Role: group.RoleOwner},
			{Group: grp(guestID, "Gast"), Role: group.RoleMember},
		},
		members: map[uuid.UUID][]group.Member{
			wgID:   {member(userID, group.RoleOwner, 0), member(benID, group.RoleMember, 1), member(cloeID, group.RoleAdmin, 2)},
			soloID: {member(userID, group.RoleOwner, 0)},
		},
		counts: map[uuid.UUID]int{wgID: 4, soloID: 1},
	}
}

func goodRequest() Request {
	return Request{Successors: []Successor{{wgID, benID}}, DeleteGroupIDs: []uuid.UUID{soloID}}
}

func TestServicePreview(t *testing.T) {
	repo := newFakeFixture()
	got, err := NewService(repo, nil).Preview(context.Background(), userID)
	if err != nil {
		t.Fatalf("Preview() error = %v", err)
	}

	if len(got.Transfers) != 1 || got.Transfers[0].Group.ID != wgID || got.Transfers[0].ListCount != 4 ||
		len(got.Transfers[0].Members) != 2 || got.Transfers[0].Suggested != cloeID {
		t.Errorf("Transfers = %+v, want WG with 2 members, 4 lists and Cloé (admin) suggested", got.Transfers)
	}
	if len(got.Deletions) != 1 || got.Deletions[0].Group.ID != soloID || got.Deletions[0].ListCount != 1 {
		t.Errorf("Deletions = %+v, want Solo with 1 list", got.Deletions)
	}
	if len(got.Leaves) != 1 || got.Leaves[0].Group.ID != guestID || got.Leaves[0].Role != group.RoleMember {
		t.Errorf("Leaves = %+v, want Gast as member", got.Leaves)
	}
	if repo.countCalls != 1 {
		t.Errorf("ListCounts called %d times, want once for the preview", repo.countCalls)
	}
	if !reflect.DeepEqual(repo.locked, []bool{false}) || len(repo.calls) != 0 {
		t.Errorf("Preview locked = %v, wrote %v; want no lock and no write", repo.locked, repo.calls)
	}
}

func TestServiceDelete(t *testing.T) {
	t.Run("success: order of writes and events", func(t *testing.T) {
		repo := newFakeFixture()
		// Wired to the repo, the publisher marks events sent before the
		// commit, so this test fails if they move into the closure.
		pub := &fakePublisher{repo: repo}
		if err := NewService(repo, pub).Delete(context.Background(), userID, goodRequest()); err != nil {
			t.Fatalf("Delete() error = %v", err)
		}

		wantCalls := []string{
			"lock user",
			"lock content 0103",
			"remove 00a0 from 0101",
			"set 00b1 owner in 0101",
			"delete group 0103",
			"detach items of 00a0",
			"delete recipes of 00a0",
			"delete user 00a0",
		}
		if !slices.Equal(repo.calls, wantCalls) {
			t.Errorf("calls = %q\nwant %q", repo.calls, wantCalls)
		}
		if !reflect.DeepEqual(repo.locked, []bool{true}) {
			t.Errorf("Memberships lock = %v, want one locked read", repo.locked)
		}
		if repo.countCalls != 0 {
			t.Errorf("ListCounts called %d times, want none while locks are held", repo.countCalls)
		}
		wantEvents := []string{
			"removed 0101 by 00a0 user 00a0",
			"removed 0105 by 00a0 user 00a0",
			"deleted 0103 by 00a0",
		}
		if !slices.Equal(pub.events, wantEvents) {
			t.Errorf("events = %q\nwant %q", pub.events, wantEvents)
		}
	})

	t.Run("no groups: only the user goes", func(t *testing.T) {
		repo, pub := &fakeRepo{userExists: true}, &fakePublisher{}
		err := NewService(repo, pub).Delete(context.Background(), userID, Request{})
		if err != nil {
			t.Fatalf("Delete() error = %v", err)
		}
		if want := []string{"lock user", "lock content", "detach items of 00a0", "delete recipes of 00a0", "delete user 00a0"}; !slices.Equal(repo.calls, want) {
			t.Errorf("calls = %q, want %q", repo.calls, want)
		}
		if len(pub.events) != 0 {
			t.Errorf("events = %q, want none", pub.events)
		}
	})

	rejected := []struct {
		name    string
		req     Request
		wantErr error
	}{
		{"outdated: successor missing", Request{DeleteGroupIDs: []uuid.UUID{soloID}}, ErrOutdated},
		{"outdated: solo group not deleted", Request{Successors: []Successor{{wgID, benID}}}, ErrOutdated},
		{"outdated: successor is no member", Request{Successors: []Successor{{wgID, dinoID}}, DeleteGroupIDs: []uuid.UUID{soloID}}, ErrOutdated},
		{"invalid: user as successor", Request{Successors: []Successor{{wgID, userID}}, DeleteGroupIDs: []uuid.UUID{soloID}}, ErrInvalidRequest},
		{"invalid: duplicate group", Request{Successors: []Successor{{wgID, benID}, {wgID, cloeID}}, DeleteGroupIDs: []uuid.UUID{soloID}}, ErrInvalidRequest},
	}
	for _, tt := range rejected {
		t.Run(tt.name, func(t *testing.T) {
			repo, pub := newFakeFixture(), &fakePublisher{}
			err := NewService(repo, pub).Delete(context.Background(), userID, tt.req)
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("Delete() error = %v, want %v", err, tt.wantErr)
			}
			// Only the lock is allowed before the check: no write, no event.
			if want := []string{"lock user"}; !slices.Equal(repo.calls, want) {
				t.Errorf("calls = %q, want only %q", repo.calls, want)
			}
			if len(pub.events) != 0 {
				t.Errorf("events = %q, want none", pub.events)
			}
		})
	}

	failures := []string{
		"lock content 0103",
		"remove 00a0 from 0101",
		"set 00b1 owner in 0101",
		"delete group 0103",
		"detach items of 00a0",
		"delete recipes of 00a0",
		"delete user 00a0",
	}
	for _, failOn := range failures {
		t.Run("repository fails at: "+failOn, func(t *testing.T) {
			repo, pub := newFakeFixture(), &fakePublisher{}
			repo.failOn = failOn
			err := NewService(repo, pub).Delete(context.Background(), userID, goodRequest())
			if !errors.Is(err, errRepo) {
				t.Fatalf("Delete() error = %v, want %v", err, errRepo)
			}
			if len(pub.events) != 0 {
				t.Errorf("events = %q, want none after a failure", pub.events)
			}
		})
	}

	// The publish calls come after InTx returns. Inside the closure they
	// would already have run here, before the commit failed.
	t.Run("a failed commit publishes nothing", func(t *testing.T) {
		repo := newFakeFixture()
		pub := &fakePublisher{repo: repo}
		repo.failCommit = true
		err := NewService(repo, pub).Delete(context.Background(), userID, goodRequest())
		if !errors.Is(err, errRepo) {
			t.Fatalf("Delete() error = %v, want %v", err, errRepo)
		}
		if len(pub.events) != 0 {
			t.Errorf("events = %q, want none after a failed commit", pub.events)
		}
	})

	t.Run("user is gone", func(t *testing.T) {
		repo, pub := newFakeFixture(), &fakePublisher{}
		repo.userExists = false
		err := NewService(repo, pub).Delete(context.Background(), userID, goodRequest())
		if !errors.Is(err, ErrNotFound) {
			t.Fatalf("Delete() error = %v, want %v", err, ErrNotFound)
		}
		if len(repo.calls) != 0 || len(pub.events) != 0 {
			t.Errorf("calls = %q, events = %q, want none", repo.calls, pub.events)
		}
	})
}
