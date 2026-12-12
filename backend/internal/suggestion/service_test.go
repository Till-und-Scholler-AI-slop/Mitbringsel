package suggestion

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/group"
)

type fakeRepo struct {
	suggestions []Suggestion
	listErr     error
	deleteErr   error

	gotGroupID      uuid.UUID
	gotLimit        int
	gotDeletedGroup uuid.UUID
	gotDeletedID    uuid.UUID
	listCalls       int
	deleteCalls     int
}

func (f *fakeRepo) ListForGroup(_ context.Context, groupID uuid.UUID, limit int) ([]Suggestion, error) {
	f.listCalls++
	f.gotGroupID = groupID
	f.gotLimit = limit
	return f.suggestions, f.listErr
}

func (f *fakeRepo) Delete(_ context.Context, groupID, suggestionID uuid.UUID) error {
	f.deleteCalls++
	f.gotDeletedGroup = groupID
	f.gotDeletedID = suggestionID
	return f.deleteErr
}

type fakeMembers struct {
	role group.Role
	err  error
}

func (f fakeMembers) MemberRole(_ context.Context, _, _ uuid.UUID) (group.Role, error) {
	return f.role, f.err
}

func TestService_ListForGroup(t *testing.T) {
	ctx := context.Background()
	actor := uuid.New()
	groupID := uuid.New()
	qty := 2.0
	unit := "l"
	now := time.Date(2026, 6, 15, 12, 0, 0, 0, time.UTC)

	t.Run("member gets suggestions capped at MaxSuggestions", func(t *testing.T) {
		want := []Suggestion{
			{ID: uuid.New(), Name: "Hafermilch", Quantity: &qty, Unit: &unit, UseCount: 4, LastUsedAt: now},
		}
		repo := &fakeRepo{suggestions: want}
		svc := NewService(repo, fakeMembers{role: group.RoleMember})

		got, err := svc.ListForGroup(ctx, actor, groupID)
		if err != nil {
			t.Fatalf("ListForGroup() error = %v", err)
		}
		if len(got) != 1 || got[0].Name != "Hafermilch" {
			t.Fatalf("ListForGroup() = %+v, want %+v", got, want)
		}
		if repo.gotGroupID != groupID || repo.gotLimit != MaxSuggestions {
			t.Errorf("repo called with groupID=%v limit=%d, want %v and %d", repo.gotGroupID, repo.gotLimit, groupID, MaxSuggestions)
		}
	})

	t.Run("outsider or unknown group gets ErrGroupNotFound", func(t *testing.T) {
		repo := &fakeRepo{}
		svc := NewService(repo, fakeMembers{err: group.ErrNotFound})

		_, err := svc.ListForGroup(ctx, actor, groupID)
		if !errors.Is(err, ErrGroupNotFound) {
			t.Fatalf("error = %v, want ErrGroupNotFound", err)
		}
		if repo.listCalls != 0 {
			t.Errorf("repo.ListForGroup called %d times, want 0", repo.listCalls)
		}
	})

	t.Run("propagates membership and repo errors", func(t *testing.T) {
		dbErr := errors.New("db down")
		if _, err := NewService(&fakeRepo{}, fakeMembers{err: dbErr}).ListForGroup(ctx, actor, groupID); !errors.Is(err, dbErr) {
			t.Errorf("membership error = %v, want %v", err, dbErr)
		}
		if _, err := NewService(&fakeRepo{listErr: dbErr}, fakeMembers{role: group.RoleOwner}).ListForGroup(ctx, actor, groupID); !errors.Is(err, dbErr) {
			t.Errorf("repo error = %v, want %v", err, dbErr)
		}
	})
}

func TestService_Delete(t *testing.T) {
	ctx := context.Background()
	actor := uuid.New()
	groupID := uuid.New()
	suggestionID := uuid.New()

	t.Run("member can forget a suggestion idempotently", func(t *testing.T) {
		repo := &fakeRepo{}
		svc := NewService(repo, fakeMembers{role: group.RoleMember})

		if err := svc.Delete(ctx, actor, groupID, suggestionID); err != nil {
			t.Fatalf("first Delete() error = %v", err)
		}
		if err := svc.Delete(ctx, actor, groupID, suggestionID); err != nil {
			t.Fatalf("second Delete() error = %v", err)
		}
		if repo.deleteCalls != 2 || repo.gotDeletedGroup != groupID || repo.gotDeletedID != suggestionID {
			t.Errorf("repo.Delete calls=%d group=%v id=%v", repo.deleteCalls, repo.gotDeletedGroup, repo.gotDeletedID)
		}
	})

	t.Run("outsider or unknown group gets ErrGroupNotFound", func(t *testing.T) {
		repo := &fakeRepo{}
		svc := NewService(repo, fakeMembers{err: group.ErrNotFound})

		err := svc.Delete(ctx, actor, groupID, suggestionID)
		if !errors.Is(err, ErrGroupNotFound) {
			t.Fatalf("error = %v, want ErrGroupNotFound", err)
		}
		if repo.deleteCalls != 0 {
			t.Errorf("repo.Delete called %d times, want 0", repo.deleteCalls)
		}
	})

	t.Run("propagates repo error", func(t *testing.T) {
		dbErr := errors.New("db down")
		svc := NewService(&fakeRepo{deleteErr: dbErr}, fakeMembers{role: group.RoleAdmin})

		if err := svc.Delete(ctx, actor, groupID, suggestionID); !errors.Is(err, dbErr) {
			t.Errorf("error = %v, want %v", err, dbErr)
		}
	})
}
