package account

import (
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/group"
)

// Fixed IDs keep failure messages readable.
var (
	userID = uuid.MustParse("00000000-0000-0000-0000-0000000000a0")
	benID  = uuid.MustParse("00000000-0000-0000-0000-0000000000b1")
	cloeID = uuid.MustParse("00000000-0000-0000-0000-0000000000c2")
	dinoID = uuid.MustParse("00000000-0000-0000-0000-0000000000d3")

	wgID     = uuid.MustParse("00000000-0000-0000-0000-000000000101")
	familyID = uuid.MustParse("00000000-0000-0000-0000-000000000102")
	soloID   = uuid.MustParse("00000000-0000-0000-0000-000000000103")
	soloTwo  = uuid.MustParse("00000000-0000-0000-0000-000000000104")
	guestID  = uuid.MustParse("00000000-0000-0000-0000-000000000105")
	adminID  = uuid.MustParse("00000000-0000-0000-0000-000000000106")

	joined = time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
)

func grp(id uuid.UUID, name string) group.Group { return group.Group{ID: id, Name: name} }

func member(id uuid.UUID, role group.Role, hoursAfter int) group.Member {
	return group.Member{UserID: id, DisplayName: id.String()[30:], Role: role, JoinedAt: joined.Add(time.Duration(hoursAfter) * time.Hour)}
}

func TestClassify(t *testing.T) {
	wg := grp(wgID, "WG")
	family := grp(familyID, "Familie")
	solo := grp(soloID, "Solo")
	guest := grp(guestID, "Gast")
	admin := grp(adminID, "Admin")

	wgMembers := []group.Member{member(userID, group.RoleOwner, 0), member(benID, group.RoleMember, 1)}
	soloMembers := []group.Member{member(userID, group.RoleOwner, 0)}

	tests := []struct {
		name        string
		memberships []group.Membership
		members     map[uuid.UUID][]group.Member
		counts      map[uuid.UUID]int
		want        Preview
	}{
		{
			name: "no groups",
			want: Preview{Transfers: []Transfer{}, Deletions: []SoloGroup{}, Leaves: []Leave{}},
		},
		{
			name:        "owner with other members is a transfer",
			memberships: []group.Membership{{Group: wg, Role: group.RoleOwner}},
			members:     map[uuid.UUID][]group.Member{wgID: wgMembers},
			counts:      map[uuid.UUID]int{wgID: 3},
			want: Preview{
				Transfers: []Transfer{{Group: wg, ListCount: 3, Members: wgMembers[1:], Suggested: benID}},
				Deletions: []SoloGroup{}, Leaves: []Leave{},
			},
		},
		{
			name:        "owner alone is deleted",
			memberships: []group.Membership{{Group: solo, Role: group.RoleOwner}},
			members:     map[uuid.UUID][]group.Member{soloID: soloMembers},
			counts:      map[uuid.UUID]int{soloID: 2},
			want: Preview{
				Transfers: []Transfer{}, Leaves: []Leave{},
				Deletions: []SoloGroup{{Group: solo, ListCount: 2}},
			},
		},
		{
			name: "admin and member leave",
			memberships: []group.Membership{
				{Group: admin, Role: group.RoleAdmin},
				{Group: guest, Role: group.RoleMember},
			},
			members: map[uuid.UUID][]group.Member{},
			want: Preview{
				Transfers: []Transfer{}, Deletions: []SoloGroup{},
				Leaves: []Leave{{Group: admin, Role: group.RoleAdmin}, {Group: guest, Role: group.RoleMember}},
			},
		},
		{
			name: "mixed, in the order of the memberships",
			memberships: []group.Membership{
				{Group: guest, Role: group.RoleMember},
				{Group: solo, Role: group.RoleOwner},
				{Group: wg, Role: group.RoleOwner},
			},
			members: map[uuid.UUID][]group.Member{wgID: wgMembers, soloID: soloMembers},
			counts:  map[uuid.UUID]int{wgID: 1},
			want: Preview{
				Transfers: []Transfer{{Group: wg, ListCount: 1, Members: wgMembers[1:], Suggested: benID}},
				Deletions: []SoloGroup{{Group: solo, ListCount: 0}},
				Leaves:    []Leave{{Group: guest, Role: group.RoleMember}},
			},
		},
		{
			name:        "missing list count is 0",
			memberships: []group.Membership{{Group: wg, Role: group.RoleOwner}},
			members:     map[uuid.UUID][]group.Member{wgID: wgMembers},
			want: Preview{
				Transfers: []Transfer{{Group: wg, ListCount: 0, Members: wgMembers[1:], Suggested: benID}},
				Deletions: []SoloGroup{}, Leaves: []Leave{},
			},
		},
		{
			name:        "an admin is suggested before an older member",
			memberships: []group.Membership{{Group: family, Role: group.RoleOwner}},
			members: map[uuid.UUID][]group.Member{familyID: {
				member(userID, group.RoleOwner, 0),
				member(benID, group.RoleMember, 1),
				member(cloeID, group.RoleAdmin, 2),
			}},
			want: Preview{
				Transfers: []Transfer{{
					Group: family, Members: []group.Member{member(benID, group.RoleMember, 1), member(cloeID, group.RoleAdmin, 2)},
					Suggested: cloeID,
				}},
				Deletions: []SoloGroup{}, Leaves: []Leave{},
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := classify(userID, tt.memberships, tt.members, tt.counts)
			if !reflect.DeepEqual(got, tt.want) {
				t.Errorf("classify() = %+v\nwant %+v", got, tt.want)
			}
		})
	}
}

func TestValidate(t *testing.T) {
	wg := Transfer{Group: grp(wgID, "WG"), Members: []group.Member{member(benID, group.RoleMember, 1), member(cloeID, group.RoleMember, 2)}, Suggested: benID}
	family := Transfer{Group: grp(familyID, "Familie"), Members: []group.Member{member(dinoID, group.RoleAdmin, 1)}, Suggested: dinoID}
	solo := SoloGroup{Group: grp(soloID, "Solo")}
	soloB := SoloGroup{Group: grp(soloTwo, "Solo 2")}

	preview := Preview{Transfers: []Transfer{wg, family}, Deletions: []SoloGroup{solo, soloB}, Leaves: []Leave{}}
	good := Request{
		Successors:     []Successor{{wgID, cloeID}, {familyID, dinoID}},
		DeleteGroupIDs: []uuid.UUID{soloID, soloTwo},
	}

	// with returns a copy of good, changed by fn.
	with := func(fn func(r *Request)) Request {
		r := Request{
			Successors:     append([]Successor(nil), good.Successors...),
			DeleteGroupIDs: append([]uuid.UUID(nil), good.DeleteGroupIDs...),
		}
		fn(&r)
		return r
	}

	tests := []struct {
		name    string
		preview Preview
		req     Request
		want    map[uuid.UUID]uuid.UUID
		wantErr error
	}{
		{
			name: "matches", preview: preview, req: good,
			want: map[uuid.UUID]uuid.UUID{wgID: cloeID, familyID: dinoID},
		},
		{
			name: "order does not matter", preview: preview,
			req: Request{
				Successors:     []Successor{{familyID, dinoID}, {wgID, benID}},
				DeleteGroupIDs: []uuid.UUID{soloTwo, soloID},
			},
			want: map[uuid.UUID]uuid.UUID{wgID: benID, familyID: dinoID},
		},
		{
			name:    "no groups and an empty request",
			preview: Preview{}, req: Request{},
			want: map[uuid.UUID]uuid.UUID{},
		},
		{
			name: "duplicate successor group", preview: preview, wantErr: ErrInvalidRequest,
			req: with(func(r *Request) { r.Successors = append(r.Successors, Successor{wgID, benID}) }),
		},
		{
			name: "duplicate delete group", preview: preview, wantErr: ErrInvalidRequest,
			req: with(func(r *Request) { r.DeleteGroupIDs = append(r.DeleteGroupIDs, soloID) }),
		},
		{
			name: "group both handed over and deleted", preview: preview, wantErr: ErrInvalidRequest,
			req: with(func(r *Request) { r.DeleteGroupIDs = append(r.DeleteGroupIDs, wgID) }),
		},
		{
			name: "nil group in successor", preview: preview, wantErr: ErrInvalidRequest,
			req: with(func(r *Request) { r.Successors[0].GroupID = uuid.Nil }),
		},
		{
			name: "nil user in successor", preview: preview, wantErr: ErrInvalidRequest,
			req: with(func(r *Request) { r.Successors[0].UserID = uuid.Nil }),
		},
		{
			name: "nil delete group", preview: preview, wantErr: ErrInvalidRequest,
			req: with(func(r *Request) { r.DeleteGroupIDs[0] = uuid.Nil }),
		},
		{
			name: "nil entries beat outdated", preview: Preview{}, wantErr: ErrInvalidRequest,
			req: Request{Successors: []Successor{{wgID, uuid.Nil}}},
		},
		{
			name: "the user as successor", preview: preview, wantErr: ErrInvalidRequest,
			req: with(func(r *Request) { r.Successors[0].UserID = userID }),
		},
		{
			name: "invalid beats outdated", preview: Preview{}, wantErr: ErrInvalidRequest,
			req: Request{Successors: []Successor{{wgID, userID}}},
		},
		{
			name: "transfer without successor", preview: preview, wantErr: ErrOutdated,
			req: with(func(r *Request) { r.Successors = r.Successors[:1] }),
		},
		{
			name: "successor for an unknown group", preview: preview, wantErr: ErrOutdated,
			req: with(func(r *Request) { r.Successors[1].GroupID = guestID }),
		},
		{
			name: "extra successor for a group that is not a transfer", preview: preview, wantErr: ErrOutdated,
			req: with(func(r *Request) { r.Successors = append(r.Successors, Successor{guestID, benID}) }),
		},
		{
			name: "successor left the group", preview: preview, wantErr: ErrOutdated,
			req: with(func(r *Request) { r.Successors[0].UserID = guestMemberID }),
		},
		{
			name: "successor belongs to another group only", preview: preview, wantErr: ErrOutdated,
			req: with(func(r *Request) { r.Successors[0].UserID = dinoID }),
		},
		{
			name: "solo group missing in the request", preview: preview, wantErr: ErrOutdated,
			req: with(func(r *Request) { r.DeleteGroupIDs = r.DeleteGroupIDs[:1] }),
		},
		{
			name: "solo group got a member and is not deleted", preview: Preview{
				Transfers: []Transfer{wg, family, {Group: grp(soloID, "Solo"), Members: []group.Member{member(benID, group.RoleMember, 1)}}},
				Deletions: []SoloGroup{soloB},
			},
			req:     Request{Successors: good.Successors, DeleteGroupIDs: []uuid.UUID{soloID, soloTwo}},
			wantErr: ErrOutdated,
		},
		{
			name: "a shared group became solo", preview: Preview{Transfers: []Transfer{family}, Deletions: []SoloGroup{solo, soloB, {Group: grp(wgID, "WG")}}},
			req:     good,
			wantErr: ErrOutdated,
		},
		{
			name: "delete id for a group that is not solo", preview: preview, wantErr: ErrOutdated,
			req: with(func(r *Request) { r.DeleteGroupIDs[1] = guestID }),
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := validate(userID, tt.preview, tt.req)
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("validate() error = %v, want %v", err, tt.wantErr)
			}
			if tt.wantErr == nil && !reflect.DeepEqual(got, tt.want) {
				t.Errorf("validate() = %v, want %v", got, tt.want)
			}
		})
	}
}

// guestMemberID is someone who is in none of the test groups.
var guestMemberID = uuid.MustParse("00000000-0000-0000-0000-0000000000e4")
