package group

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestSuggestSuccessor(t *testing.T) {
	base := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	owner := uuid.MustParse("00000000-0000-0000-0000-0000000000aa")
	idLow := uuid.MustParse("00000000-0000-0000-0000-000000000001")
	idHigh := uuid.MustParse("00000000-0000-0000-0000-000000000002")
	idOther := uuid.MustParse("00000000-0000-0000-0000-000000000003")

	ownerMember := Member{UserID: owner, Role: RoleOwner, JoinedAt: base}
	at := func(d time.Duration) time.Time { return base.Add(d) }

	tests := []struct {
		name    string
		members []Member
		want    uuid.UUID
		wantOK  bool
	}{
		{name: "no members", members: nil},
		{name: "only the owner", members: []Member{ownerMember}},
		{
			name: "only members: the one who joined first",
			members: []Member{
				ownerMember,
				{UserID: idHigh, Role: RoleMember, JoinedAt: at(2 * time.Hour)},
				{UserID: idLow, Role: RoleMember, JoinedAt: at(time.Hour)},
			},
			want: idLow, wantOK: true,
		},
		{
			name: "a younger admin beats an older member",
			members: []Member{
				ownerMember,
				{UserID: idLow, Role: RoleMember, JoinedAt: at(time.Hour)},
				{UserID: idHigh, Role: RoleAdmin, JoinedAt: at(5 * time.Hour)},
			},
			want: idHigh, wantOK: true,
		},
		{
			name: "two admins: the one who joined first",
			members: []Member{
				ownerMember,
				{UserID: idLow, Role: RoleAdmin, JoinedAt: at(3 * time.Hour)},
				{UserID: idHigh, Role: RoleAdmin, JoinedAt: at(time.Hour)},
			},
			want: idHigh, wantOK: true,
		},
		{
			name: "same JoinedAt: the smaller user ID",
			members: []Member{
				ownerMember,
				{UserID: idHigh, Role: RoleMember, JoinedAt: at(time.Hour)},
				{UserID: idOther, Role: RoleMember, JoinedAt: at(time.Hour)},
				{UserID: idLow, Role: RoleMember, JoinedAt: at(time.Hour)},
			},
			want: idLow, wantOK: true,
		},
		{
			name: "the owner is not first in the slice",
			members: []Member{
				{UserID: idHigh, Role: RoleMember, JoinedAt: at(2 * time.Hour)},
				ownerMember,
				{UserID: idLow, Role: RoleMember, JoinedAt: at(time.Hour)},
			},
			want: idLow, wantOK: true,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, ok := SuggestSuccessor(tt.members, owner)
			if ok != tt.wantOK {
				t.Fatalf("ok = %v, want %v", ok, tt.wantOK)
			}
			if ok && got.UserID != tt.want {
				t.Errorf("successor = %v, want %v", got.UserID, tt.want)
			}
		})
	}
}
