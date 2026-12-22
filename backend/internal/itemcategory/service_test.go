package itemcategory

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/group"
	"tuolino/internal/item"
	"tuolino/internal/suggestion"
)

type fakeRepo struct {
	stored  suggestion.Suggestion
	changed bool
	err     error

	calls  int
	group  uuid.UUID
	got    Assignment
	gotNow time.Time
}

func (f *fakeRepo) Set(_ context.Context, groupID uuid.UUID, a Assignment, now time.Time) (suggestion.Suggestion, bool, error) {
	f.calls++
	f.group, f.got, f.gotNow = groupID, a, now
	return f.stored, f.changed, f.err
}

type fakeMembers struct{ err error }

func (f fakeMembers) MemberRole(context.Context, uuid.UUID, uuid.UUID) (group.Role, error) {
	return group.RoleMember, f.err
}

type published struct {
	groupID, actor uuid.UUID
	s              suggestion.Suggestion
}

type fakePublisher struct{ events []published }

func (f *fakePublisher) ItemCategoryChanged(_ context.Context, groupID, actor uuid.UUID, s suggestion.Suggestion) {
	f.events = append(f.events, published{groupID, actor, s})
}

var testNow = time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)

func ptr[T any](v T) *T { return &v }

func mustHLC(t *testing.T, wall time.Time, counter uint16, node string) item.HLC {
	t.Helper()
	clock, err := item.NewHLC(wall, counter, node)
	if err != nil {
		t.Fatalf("NewHLC: %v", err)
	}
	return clock
}

func newTestService(repo Repository, members MemberLookup, pub Publisher) *Service {
	s := NewService(repo, members, pub)
	s.now = func() time.Time { return testNow }
	return s
}

func TestService_Set(t *testing.T) {
	ctx := context.Background()
	actor, groupID := uuid.New(), uuid.New()
	clock := mustHLC(t, testNow, 1, "anna")

	t.Run("cleans the name, stores and publishes what is stored", func(t *testing.T) {
		repo := &fakeRepo{stored: suggestion.Suggestion{Name: "Eier"}, changed: true}
		pub := &fakePublisher{}

		got, err := newTestService(repo, fakeMembers{}, pub).Set(ctx, actor, groupID,
			Assignment{Name: "  Eier ", Category: ptr(Chilled), Clock: clock})
		if err != nil {
			t.Fatalf("Set() error = %v", err)
		}
		if got.Name != "Eier" {
			t.Errorf("Set() = %+v, want the stored suggestion", got)
		}
		if repo.group != groupID || repo.got.Name != "Eier" || *repo.got.Category != Chilled || repo.got.Clock != clock || !repo.gotNow.Equal(testNow) {
			t.Errorf("repo got group %s, %+v at %s", repo.group, repo.got, repo.gotNow)
		}
		if len(pub.events) != 1 || pub.events[0].groupID != groupID || pub.events[0].actor != actor || pub.events[0].s.Name != "Eier" {
			t.Errorf("published %+v, want the stored suggestion once", pub.events)
		}
	})

	t.Run("an assignment that lost is no error and not published", func(t *testing.T) {
		repo := &fakeRepo{stored: suggestion.Suggestion{Name: "Eier", Category: ptr("pantry")}}
		pub := &fakePublisher{}

		got, err := newTestService(repo, fakeMembers{}, pub).Set(ctx, actor, groupID,
			Assignment{Name: "Eier", Category: ptr(Chilled), Clock: clock})
		if err != nil || got.Category == nil || *got.Category != "pantry" {
			t.Errorf("Set() = %+v, %v, want the stored suggestion", got, err)
		}
		if len(pub.events) != 0 {
			t.Errorf("published %+v, want nothing", pub.events)
		}
	})

	t.Run("no category is passed on, and nobody has to listen", func(t *testing.T) {
		repo := &fakeRepo{changed: true}
		if _, err := newTestService(repo, fakeMembers{}, nil).Set(ctx, actor, groupID,
			Assignment{Name: "Eier", Clock: clock}); err != nil {
			t.Fatalf("Set() error = %v", err)
		}
		if repo.calls != 1 || repo.got.Category != nil {
			t.Errorf("repo got %+v in %d calls", repo.got, repo.calls)
		}
	})
}

func TestService_Set_clockAhead(t *testing.T) {
	tests := []struct {
		name  string
		ahead time.Duration
		want  time.Time
	}{
		{"behind stays", -time.Hour, testNow.Add(-time.Hour)},
		{"at the limit stays", item.MaxClockSkew, testNow.Add(item.MaxClockSkew)},
		{"above the limit becomes the server time", item.MaxClockSkew + time.Millisecond, testNow},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo := &fakeRepo{}
			_, err := newTestService(repo, fakeMembers{}, nil).Set(context.Background(), uuid.New(), uuid.New(),
				Assignment{Name: "Eier", Category: ptr(Chilled), Clock: mustHLC(t, testNow.Add(tt.ahead), 7, "anna")})
			if err != nil {
				t.Fatalf("Set() error = %v", err)
			}
			// The counter and the node stay, so changes of one device keep
			// their order.
			if want := mustHLC(t, tt.want, 7, "anna"); repo.got.Clock != want {
				t.Errorf("clock = %s, want %s", repo.got.Clock, want)
			}
		})
	}
}

func TestService_Set_refused(t *testing.T) {
	dbErr := errors.New("db down")
	valid := Assignment{Name: "Eier", Category: ptr(Chilled), Clock: mustHLC(t, testNow, 0, "anna")}
	with := func(change func(*Assignment)) Assignment {
		a := valid
		change(&a)
		return a
	}
	tests := []struct {
		name      string
		a         Assignment
		members   error
		repo      error
		want      error
		wantCalls int
	}{
		{name: "not a member, even with invalid input", a: Assignment{}, members: group.ErrNotFound, want: ErrGroupNotFound},
		{name: "membership lookup fails", a: valid, members: dbErr, want: dbErr},
		{name: "blank name", a: with(func(a *Assignment) { a.Name = "  " }), want: item.ErrInvalidName},
		{name: "name too long", a: with(func(a *Assignment) { a.Name = strings.Repeat("ä", item.MaxNameLength+1) }), want: item.ErrInvalidName},
		{name: "NUL in the name", a: with(func(a *Assignment) { a.Name = "Ei\x00er" }), want: item.ErrInvalidName},
		{name: "unknown category", a: with(func(a *Assignment) { a.Category = ptr(Category("toys")) }), want: ErrInvalidCategory},
		{name: "empty category", a: with(func(a *Assignment) { a.Category = ptr(Category("")) }), want: ErrInvalidCategory},
		{name: "invalid clock", a: with(func(a *Assignment) { a.Clock = "now" }), want: item.ErrInvalidHLC},
		{name: "group deleted meanwhile", a: valid, repo: ErrGroupNotFound, want: ErrGroupNotFound, wantCalls: 1},
		{name: "database fails", a: valid, repo: dbErr, want: dbErr, wantCalls: 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// changed is true, so an event would show if the error were ignored.
			repo := &fakeRepo{err: tt.repo, changed: true}
			pub := &fakePublisher{}
			_, err := newTestService(repo, fakeMembers{err: tt.members}, pub).Set(context.Background(), uuid.New(), uuid.New(), tt.a)
			if !errors.Is(err, tt.want) {
				t.Errorf("Set() error = %v, want %v", err, tt.want)
			}
			if repo.calls != tt.wantCalls || len(pub.events) != 0 {
				t.Errorf("%d repository calls and %d events, want %d and 0", repo.calls, len(pub.events), tt.wantCalls)
			}
		})
	}
}
