package activity

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/group"
)

var errRepo = errors.New("repository failure")

type fakeMembers struct {
	roles map[uuid.UUID]map[uuid.UUID]group.Role
	err   error
}

func (f *fakeMembers) MemberRole(_ context.Context, groupID, userID uuid.UUID) (group.Role, error) {
	if f.err != nil {
		return "", f.err
	}
	role, ok := f.roles[groupID][userID]
	if !ok {
		return "", group.ErrNotFound
	}
	return role, nil
}

type fakeRepo struct {
	entries []Entry
	err     error

	gotGroupID uuid.UUID
	gotBefore  *Cursor
	gotLimit   int
	gotCutoff  time.Time
	deleted    int64
}

func (f *fakeRepo) ListForGroup(_ context.Context, groupID uuid.UUID, before *Cursor, limit int) ([]Entry, error) {
	f.gotGroupID = groupID
	f.gotBefore = before
	f.gotLimit = limit
	if f.err != nil {
		return nil, f.err
	}
	if len(f.entries) > limit {
		return f.entries[:limit], nil
	}
	return f.entries, nil
}

func (f *fakeRepo) DeleteOlderThan(_ context.Context, cutoff time.Time) (int64, error) {
	f.gotCutoff = cutoff
	if f.err != nil {
		return 0, f.err
	}
	return f.deleted, nil
}

func TestServiceListForGroup(t *testing.T) {
	ctx := context.Background()
	groupID := uuid.MustParse("0190a8c4-0000-7000-8000-0000000000a1")
	memberID := uuid.MustParse("0190a8c4-0000-7000-8000-0000000000b1")
	outsiderID := uuid.MustParse("0190a8c4-0000-7000-8000-0000000000b2")
	t1 := time.Date(2026, 6, 15, 12, 0, 0, 0, time.UTC)
	t2 := t1.Add(-time.Minute)
	t3 := t2.Add(-time.Minute)
	e1 := Entry{ID: uuid.MustParse("0190a8c4-0000-7000-8000-000000000003"), GroupID: groupID, CreatedAt: t1}
	e2 := Entry{ID: uuid.MustParse("0190a8c4-0000-7000-8000-000000000002"), GroupID: groupID, CreatedAt: t2}
	e3 := Entry{ID: uuid.MustParse("0190a8c4-0000-7000-8000-000000000001"), GroupID: groupID, CreatedAt: t3}

	members := &fakeMembers{
		roles: map[uuid.UUID]map[uuid.UUID]group.Role{
			groupID: {memberID: group.RoleMember},
		},
	}

	t.Run("outsider gets ErrGroupNotFound even with invalid params", func(t *testing.T) {
		repo := &fakeRepo{}
		svc := NewService(repo, members)
		if _, err := svc.ListForGroup(ctx, outsiderID, groupID, "not-a-cursor", -5); !errors.Is(err, ErrGroupNotFound) {
			t.Errorf("error = %v, want ErrGroupNotFound", err)
		}
	})

	t.Run("default limit when zero", func(t *testing.T) {
		repo := &fakeRepo{entries: []Entry{e1}}
		svc := NewService(repo, members)
		page, err := svc.ListForGroup(ctx, memberID, groupID, "", 0)
		if err != nil {
			t.Fatalf("error = %v", err)
		}
		if repo.gotLimit != DefaultLimit+1 {
			t.Errorf("repo limit = %d, want %d", repo.gotLimit, DefaultLimit+1)
		}
		if repo.gotBefore != nil {
			t.Errorf("repo before = %v, want nil", repo.gotBefore)
		}
		if len(page.Entries) != 1 || page.NextCursor != "" {
			t.Errorf("page = %+v, want 1 entry and empty NextCursor", page)
		}
	})

	t.Run("limit boundaries", func(t *testing.T) {
		for _, bad := range []int{-1, MaxLimit + 1} {
			repo := &fakeRepo{}
			svc := NewService(repo, members)
			if _, err := svc.ListForGroup(ctx, memberID, groupID, "", bad); !errors.Is(err, ErrInvalidLimit) {
				t.Errorf("limit=%d error = %v, want ErrInvalidLimit", bad, err)
			}
		}
	})

	t.Run("invalid cursor", func(t *testing.T) {
		repo := &fakeRepo{}
		svc := NewService(repo, members)
		if _, err := svc.ListForGroup(ctx, memberID, groupID, "bad", 10); !errors.Is(err, ErrInvalidCursor) {
			t.Errorf("error = %v, want ErrInvalidCursor", err)
		}
	})

	t.Run("sets NextCursor when more entries exist", func(t *testing.T) {
		repo := &fakeRepo{entries: []Entry{e1, e2, e3}}
		svc := NewService(repo, members)
		page, err := svc.ListForGroup(ctx, memberID, groupID, "", 2)
		if err != nil {
			t.Fatalf("error = %v", err)
		}
		if len(page.Entries) != 2 {
			t.Fatalf("len(Entries) = %d, want 2", len(page.Entries))
		}
		wantCursor := Cursor{CreatedAt: e2.CreatedAt, ID: e2.ID}.Encode()
		if page.NextCursor != wantCursor {
			t.Errorf("NextCursor = %q, want %q", page.NextCursor, wantCursor)
		}
	})

	t.Run("decodes before cursor for repository", func(t *testing.T) {
		repo := &fakeRepo{entries: []Entry{e3}}
		svc := NewService(repo, members)
		token := Cursor{CreatedAt: e2.CreatedAt, ID: e2.ID}.Encode()
		if _, err := svc.ListForGroup(ctx, memberID, groupID, token, 2); err != nil {
			t.Fatalf("error = %v", err)
		}
		if repo.gotBefore == nil || repo.gotBefore.ID != e2.ID || !repo.gotBefore.CreatedAt.Equal(e2.CreatedAt) {
			t.Errorf("repo before = %+v, want %+v", repo.gotBefore, Cursor{CreatedAt: e2.CreatedAt, ID: e2.ID})
		}
	})

	t.Run("propagates repository error", func(t *testing.T) {
		repo := &fakeRepo{err: errRepo}
		svc := NewService(repo, members)
		if _, err := svc.ListForGroup(ctx, memberID, groupID, "", 10); !errors.Is(err, errRepo) {
			t.Errorf("error = %v, want errRepo", err)
		}
	})
}

func TestServiceDeleteOld(t *testing.T) {
	now := time.Date(2026, 6, 15, 12, 0, 0, 0, time.UTC)
	repo := &fakeRepo{deleted: 7}
	svc := NewService(repo, &fakeMembers{})
	svc.now = func() time.Time { return now }

	deleted, err := svc.DeleteOld(context.Background())
	if err != nil {
		t.Fatalf("DeleteOld() error = %v", err)
	}
	if deleted != 7 {
		t.Errorf("deleted = %d, want 7", deleted)
	}
	wantCutoff := now.Add(-Retention)
	if !repo.gotCutoff.Equal(wantCutoff) {
		t.Errorf("cutoff = %v, want %v", repo.gotCutoff, wantCutoff)
	}
}
