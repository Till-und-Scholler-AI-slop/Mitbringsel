package account

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/group"
	"tuolino/internal/item"
	"tuolino/internal/list"
	"tuolino/internal/platform/db/dbtest"
	"tuolino/internal/platform/db/sqlcgen"
)

// fixture is a small world around the user "anna": a WG she owns with Ben
// and Cloé, a household she owns alone, and Ben's household where she is a
// member. Everything she wrote is in there: items, activity, invites.
type fixture struct {
	anna, ben, cloe uuid.UUID
	// wg is owned by anna and shared; solo is owned by anna alone; bens is
	// owned by ben, anna is a member.
	wg, solo, bens uuid.UUID
	// listWG is a list of wg, listSolo one of solo.
	listWG, listSolo uuid.UUID
	// itemChecked is checked and edited by anna in bens, inviteBens was
	// created by anna in bens.
	itemChecked, inviteBens uuid.UUID
}

func newUser(t *testing.T, pool *pgxpool.Pool, name string) uuid.UUID {
	t.Helper()
	u, err := sqlcgen.New(pool).UpsertUserByGoogleSub(context.Background(), sqlcgen.UpsertUserByGoogleSubParams{
		GoogleSub:   "sub-" + name,
		Email:       name + "@example.com",
		DisplayName: name,
	})
	if err != nil {
		t.Fatalf("create user %s: %v", name, err)
	}
	return u.ID
}

// exec runs a statement of the test setup and fails the test on error.
func exec(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), sql, args...); err != nil {
		t.Fatalf("exec %q: %v", sql, err)
	}
}

func newGroup(t *testing.T, pool *pgxpool.Pool, name string, owner uuid.UUID) uuid.UUID {
	t.Helper()
	ctx := context.Background()
	q := sqlcgen.New(pool)
	g, err := q.CreateGroup(ctx, sqlcgen.CreateGroupParams{Name: name, CreatedBy: &owner})
	if err != nil {
		t.Fatalf("create group %s: %v", name, err)
	}
	addMember(t, pool, g.ID, owner, group.RoleOwner)
	return g.ID
}

func addMember(t *testing.T, pool *pgxpool.Pool, groupID, userID uuid.UUID, role group.Role) {
	t.Helper()
	err := sqlcgen.New(pool).AddGroupMember(context.Background(), sqlcgen.AddGroupMemberParams{
		GroupID: groupID, UserID: userID, Role: string(role),
	})
	if err != nil {
		t.Fatalf("add member: %v", err)
	}
}

func newList(t *testing.T, pool *pgxpool.Pool, groupID uuid.UUID, name string, archived bool) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	err := pool.QueryRow(context.Background(),
		`INSERT INTO lists (group_id, name, archived_at) VALUES ($1, $2, CASE WHEN $3 THEN now() END) RETURNING id`,
		groupID, name, archived).Scan(&id)
	if err != nil {
		t.Fatalf("create list %s: %v", name, err)
	}
	return id
}

// newFixture builds the world described at fixture. name keeps the users
// unique across subtests that share one database.
func newFixture(t *testing.T, pool *pgxpool.Pool, name string) fixture {
	t.Helper()
	f := fixture{
		anna: newUser(t, pool, name+"-anna"),
		ben:  newUser(t, pool, name+"-ben"),
		cloe: newUser(t, pool, name+"-cloe"),
	}
	f.wg = newGroup(t, pool, "WG", f.anna)
	addMember(t, pool, f.wg, f.ben, group.RoleMember)
	addMember(t, pool, f.wg, f.cloe, group.RoleAdmin)
	f.solo = newGroup(t, pool, "Solo", f.anna)
	f.bens = newGroup(t, pool, "Bens", f.ben)
	addMember(t, pool, f.bens, f.anna, group.RoleMember)

	f.listWG = newList(t, pool, f.wg, "Einkauf", false)
	newList(t, pool, f.wg, "Grillparty", true)
	f.listSolo = newList(t, pool, f.solo, "Nur ich", false)
	listBens := newList(t, pool, f.bens, "Bens Liste", false)

	// Items and activity in the groups: the solo list goes away with the
	// group, the one in Bens' household stays.
	exec(t, pool, `INSERT INTO items (id, list_id, name, created_by, updated_by) VALUES ($1, $2, 'Milch', $3, $3)`,
		uuid.New(), f.listSolo, f.anna)
	f.itemChecked = uuid.New()
	exec(t, pool, `INSERT INTO items (id, list_id, name, checked, checked_by, checked_at, created_by, updated_by)
		VALUES ($1, $2, 'Brot', true, $3, now(), $3, $3)`, f.itemChecked, listBens, f.anna)
	exec(t, pool, `INSERT INTO activity_entries (group_id, list_id, actor_id, kind, item_name)
		VALUES ($1, $2, $3, 'added', 'Milch')`, f.solo, f.listSolo, f.anna)
	exec(t, pool, `INSERT INTO activity_entries (group_id, list_id, actor_id, kind, item_name)
		VALUES ($1, $2, $3, 'added', 'Brot')`, f.bens, listBens, f.anna)

	// A pending invite of the solo group does not make it a shared one.
	exec(t, pool, `INSERT INTO group_invites (group_id, token_hash, created_by, expires_at)
		VALUES ($1, $2, $3, now() + interval '1 day')`, f.solo, hash(), f.anna)
	f.inviteBens = uuid.New()
	exec(t, pool, `INSERT INTO group_invites (id, group_id, token_hash, created_by, expires_at)
		VALUES ($1, $2, $3, $4, now() + interval '1 day')`, f.inviteBens, f.bens, hash(), f.anna)

	// Two sessions of anna.
	for range 2 {
		exec(t, pool, `INSERT INTO sessions (id_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 day')`,
			hash(), f.anna)
	}
	return f
}

// hash returns 32 random bytes, the size of a SHA-256 hash.
func hash() []byte {
	a, b := uuid.New(), uuid.New()
	return append(a[:], b[:]...)
}

func count(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(context.Background(), sql, args...).Scan(&n); err != nil {
		t.Fatalf("count %q: %v", sql, err)
	}
	return n
}

// role returns the role of the user in the group, "" if not a member.
func role(t *testing.T, pool *pgxpool.Pool, groupID, userID uuid.UUID) string {
	t.Helper()
	var r string
	err := pool.QueryRow(context.Background(),
		`SELECT coalesce((SELECT role FROM group_members WHERE group_id = $1 AND user_id = $2), '')`,
		groupID, userID).Scan(&r)
	if err != nil {
		t.Fatalf("read role: %v", err)
	}
	return r
}

// TestPostgresRepository shares one container across its subtests; each
// subtest creates its own users and groups.
func TestPostgresRepository(t *testing.T) {
	pool := dbtest.NewPool(t)
	repo := NewPostgresRepository(pool)
	svc := NewService(repo, nil)
	ctx := context.Background()

	t.Run("preview classifies the groups with list counts", func(t *testing.T) {
		f := newFixture(t, pool, "preview")

		p, err := svc.Preview(ctx, f.anna)
		if err != nil {
			t.Fatalf("Preview() error = %v", err)
		}
		if len(p.Transfers) != 1 || p.Transfers[0].Group.ID != f.wg {
			t.Fatalf("Transfers = %+v, want only the WG", p.Transfers)
		}
		tr := p.Transfers[0]
		// The archived list counts, too.
		if tr.ListCount != 2 {
			t.Errorf("ListCount = %d, want 2 (archived included)", tr.ListCount)
		}
		if len(tr.Members) != 2 || tr.Members[0].UserID != f.ben || tr.Members[1].UserID != f.cloe {
			t.Errorf("Members = %+v, want ben then cloe, without anna", tr.Members)
		}
		if tr.Suggested != f.cloe {
			t.Errorf("Suggested = %v, want cloe (admin)", tr.Suggested)
		}
		// The pending invite does not count as a member.
		if len(p.Deletions) != 1 || p.Deletions[0].Group.ID != f.solo || p.Deletions[0].ListCount != 1 {
			t.Errorf("Deletions = %+v, want Solo with 1 list", p.Deletions)
		}
		if len(p.Leaves) != 1 || p.Leaves[0].Group.ID != f.bens || p.Leaves[0].Role != group.RoleMember {
			t.Errorf("Leaves = %+v, want Bens as member", p.Leaves)
		}
	})

	t.Run("count lists leaves out groups without lists", func(t *testing.T) {
		f := newFixture(t, pool, "counts")
		empty := newGroup(t, pool, "Leer", f.anna)

		got, err := repo.ListCounts(ctx, []uuid.UUID{f.wg, empty})
		if err != nil {
			t.Fatalf("ListCounts() error = %v", err)
		}
		if got[f.wg] != 2 {
			t.Errorf("count of wg = %d, want 2", got[f.wg])
		}
		if _, ok := got[empty]; ok {
			t.Errorf("group without lists is in the map: %v", got)
		}
	})

	t.Run("delete hands over, deletes and leaves", func(t *testing.T) {
		f := newFixture(t, pool, "delete")
		req := Request{
			Successors:     []Successor{{GroupID: f.wg, UserID: f.ben}},
			DeleteGroupIDs: []uuid.UUID{f.solo},
		}
		if err := svc.Delete(ctx, f.anna, req); err != nil {
			t.Fatalf("Delete() error = %v", err)
		}

		// Handover: Ben owns the WG, Anna is out, Cloé is untouched.
		if got := role(t, pool, f.wg, f.ben); got != "owner" {
			t.Errorf("ben in wg = %q, want owner", got)
		}
		if got := role(t, pool, f.wg, f.cloe); got != "admin" {
			t.Errorf("cloe in wg = %q, want admin", got)
		}
		if got := count(t, pool, `SELECT count(*) FROM group_members WHERE group_id = $1 AND user_id = $2`, f.wg, f.anna); got != 0 {
			t.Errorf("anna is still a member of the wg")
		}

		// The solo group is gone with everything in it.
		for table, col := range map[string]string{
			"groups": "id", "group_members": "group_id", "lists": "group_id",
			"group_invites": "group_id", "activity_entries": "group_id",
		} {
			if n := count(t, pool, `SELECT count(*) FROM `+table+` WHERE `+col+` = $1`, f.solo); n != 0 {
				t.Errorf("%s: %d rows of the solo group left", table, n)
			}
		}
		if n := count(t, pool, `SELECT count(*) FROM items WHERE list_id = $1`, f.listSolo); n != 0 {
			t.Errorf("items: %d rows of the solo group left", n)
		}

		// Bens household stays, anna left it.
		if n := count(t, pool, `SELECT count(*) FROM groups WHERE id = $1`, f.bens); n != 1 {
			t.Errorf("Bens household is gone")
		}
		if got := role(t, pool, f.bens, f.anna); got != "" {
			t.Errorf("anna in bens = %q, want not a member", got)
		}
		if got := role(t, pool, f.bens, f.ben); got != "owner" {
			t.Errorf("ben in bens = %q, want owner", got)
		}

		// The user and the sessions are gone.
		if n := count(t, pool, `SELECT count(*) FROM users WHERE id = $1`, f.anna); n != 0 {
			t.Errorf("user still exists")
		}
		if n := count(t, pool, `SELECT count(*) FROM sessions WHERE user_id = $1`, f.anna); n != 0 {
			t.Errorf("%d sessions left", n)
		}

		// Authors in the remaining groups are NULL, the content stays.
		var checked bool
		var checkedBy, createdBy, updatedBy *uuid.UUID
		err := pool.QueryRow(ctx, `SELECT checked, checked_by, created_by, updated_by FROM items WHERE id = $1`, f.itemChecked).
			Scan(&checked, &checkedBy, &createdBy, &updatedBy)
		if err != nil {
			t.Fatalf("read item: %v", err)
		}
		if !checked || checkedBy != nil || createdBy != nil || updatedBy != nil {
			t.Errorf("item checked=%v checked_by=%v created_by=%v updated_by=%v, want checked with all authors NULL",
				checked, checkedBy, createdBy, updatedBy)
		}
		if n := count(t, pool, `SELECT count(*) FROM activity_entries WHERE group_id = $1 AND actor_id IS NULL`, f.bens); n != 1 {
			t.Errorf("activity entries of bens without actor = %d, want 1", n)
		}
		if n := count(t, pool, `SELECT count(*) FROM groups WHERE id = ANY($1) AND created_by IS NULL`, []uuid.UUID{f.wg}); n != 1 {
			t.Errorf("wg created_by is not NULL")
		}

		// The invite stays valid without its author.
		var inviteBy *uuid.UUID
		var expires time.Time
		if err := pool.QueryRow(ctx, `SELECT created_by, expires_at FROM group_invites WHERE id = $1`, f.inviteBens).
			Scan(&inviteBy, &expires); err != nil {
			t.Fatalf("read invite: %v", err)
		}
		if inviteBy != nil || !expires.After(time.Now()) {
			t.Errorf("invite created_by = %v, expires %v, want NULL and still valid", inviteBy, expires)
		}
	})

	t.Run("signing in with the same Google account makes a new user", func(t *testing.T) {
		f := newFixture(t, pool, "resignin")
		q := sqlcgen.New(pool)
		if err := svc.Delete(ctx, f.anna, Request{
			Successors:     []Successor{{GroupID: f.wg, UserID: f.ben}},
			DeleteGroupIDs: []uuid.UUID{f.solo},
		}); err != nil {
			t.Fatalf("Delete() error = %v", err)
		}

		again, err := q.UpsertUserByGoogleSub(ctx, sqlcgen.UpsertUserByGoogleSubParams{
			GoogleSub: "sub-resignin-anna", Email: "resignin-anna@example.com", DisplayName: "Anna",
		})
		if err != nil {
			t.Fatalf("sign in again: %v", err)
		}
		if again.ID == f.anna {
			t.Errorf("signing in again returned the deleted user ID")
		}
		if n := count(t, pool, `SELECT count(*) FROM group_members WHERE user_id = $1`, again.ID); n != 0 {
			t.Errorf("new user is a member of %d groups, want none", n)
		}
	})

	t.Run("an outdated request changes nothing", func(t *testing.T) {
		f := newFixture(t, pool, "outdated")
		// Ben leaves between the preview and the deletion.
		exec(t, pool, `DELETE FROM group_members WHERE group_id = $1 AND user_id = $2`, f.wg, f.ben)

		err := svc.Delete(ctx, f.anna, Request{
			Successors:     []Successor{{GroupID: f.wg, UserID: f.ben}},
			DeleteGroupIDs: []uuid.UUID{f.solo},
		})
		if !errors.Is(err, ErrOutdated) {
			t.Fatalf("Delete() error = %v, want %v", err, ErrOutdated)
		}
		if n := count(t, pool, `SELECT count(*) FROM users WHERE id = $1`, f.anna); n != 1 {
			t.Errorf("user was deleted")
		}
		if got := role(t, pool, f.wg, f.anna); got != "owner" {
			t.Errorf("anna in wg = %q, want still owner", got)
		}
		if n := count(t, pool, `SELECT count(*) FROM groups WHERE id = $1`, f.solo); n != 1 {
			t.Errorf("solo group was deleted")
		}
	})

	t.Run("a failure in the middle rolls everything back", func(t *testing.T) {
		f := newFixture(t, pool, "rollback")
		// Promoting a user who is not in the group hits no row: SetRole
		// fails after the owner was already removed. validate would stop
		// this earlier, so the repository is called directly.
		stranger := newUser(t, pool, "rollback-stranger")
		err := repo.InTx(ctx, func(tx Repository) error {
			if err := tx.RemoveMember(ctx, f.wg, f.anna); err != nil {
				return err
			}
			return tx.SetRole(ctx, f.wg, stranger, group.RoleOwner)
		})
		if err == nil {
			t.Fatal("InTx() error = nil, want the failed SetRole")
		}
		if got := role(t, pool, f.wg, f.anna); got != "owner" {
			t.Errorf("anna in wg = %q, want still owner after rollback", got)
		}
	})

	t.Run("a deleted user is not found", func(t *testing.T) {
		f := newFixture(t, pool, "gone")
		req := Request{
			Successors:     []Successor{{GroupID: f.wg, UserID: f.ben}},
			DeleteGroupIDs: []uuid.UUID{f.solo},
		}
		if err := svc.Delete(ctx, f.anna, req); err != nil {
			t.Fatalf("first Delete() error = %v", err)
		}
		if err := svc.Delete(ctx, f.anna, req); !errors.Is(err, ErrNotFound) {
			t.Errorf("second Delete() error = %v, want %v", err, ErrNotFound)
		}
	})

	t.Run("two deletions of one account run one after the other", func(t *testing.T) {
		f := newFixture(t, pool, "twice")
		req := Request{
			Successors:     []Successor{{GroupID: f.wg, UserID: f.ben}},
			DeleteGroupIDs: []uuid.UUID{f.solo},
		}
		errs := make(chan error, 2)
		for range 2 {
			go func() { errs <- svc.Delete(ctx, f.anna, req) }()
		}
		var ok, notFound int
		for range 2 {
			switch err := <-errs; {
			case err == nil:
				ok++
			case errors.Is(err, ErrNotFound):
				notFound++
			default:
				t.Errorf("Delete() error = %v", err)
			}
		}
		if ok != 1 || notFound != 1 {
			t.Errorf("results: %d ok, %d not found, want one of each", ok, notFound)
		}
	})
}

// TestDelete_recipeItems deletes accounts whose recipes are the origin of
// items on a list, written by item.AddBatch like in the app. PostgreSQL
// refused that while the recipes only went with the user row, see
// Service.Delete.
func TestDelete_recipeItems(t *testing.T) {
	pool := dbtest.NewPool(t)
	ctx := context.Background()
	svc := NewService(NewPostgresRepository(pool), nil)
	lists := list.NewService(list.NewPostgresRepository(pool), group.NewPostgresRepository(pool), nil)
	items := item.NewService(item.NewPostgresRepository(pool), lists, nil)

	newRecipe := func(t *testing.T, author uuid.UUID, visibility string) uuid.UUID {
		t.Helper()
		var id uuid.UUID
		err := pool.QueryRow(ctx, `INSERT INTO recipes (author_id, visibility, title, servings, locale)
			VALUES ($1, $2, 'Lasagne', 4, 'de') RETURNING id`, author, visibility).Scan(&id)
		if err != nil {
			t.Fatalf("create recipe: %v", err)
		}
		return id
	}
	newID := func(t *testing.T) uuid.UUID {
		t.Helper()
		id, err := uuid.NewV7()
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	clock := func(t *testing.T) item.HLC {
		t.Helper()
		c, err := item.NewHLC(time.Now(), 0, "test")
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	// addBatch puts eggs from the recipe on the list and returns their ID.
	// The reference is checked: without it the test would prove nothing.
	addBatch := func(t *testing.T, actor, listID, recipeID uuid.UUID) uuid.UUID {
		t.Helper()
		got, err := items.AddBatch(ctx, actor, listID, item.Batch{
			RecipeID: recipeID,
			Creates:  []item.NewItem{{ID: newID(t), Name: "Eier"}},
		}, clock(t))
		if err != nil {
			t.Fatalf("AddBatch() error = %v", err)
		}
		if len(got.Items) != 1 || got.Items[0].RecipeID == nil || *got.Items[0].RecipeID != recipeID {
			t.Fatalf("AddBatch() = %+v, want one item from the recipe", got)
		}
		return got.Items[0].ID
	}
	check := func(t *testing.T, actor, itemID uuid.UUID) {
		t.Helper()
		if _, err := items.Update(ctx, actor, itemID, item.Change{Checked: item.Some(true)}, clock(t)); err != nil {
			t.Fatalf("check item: %v", err)
		}
	}

	tests := []struct {
		name       string
		visibility string
		// put adds the recipe to the list and touches the item.
		put func(t *testing.T, anna, ben, listID, recipeID uuid.UUID) uuid.UUID
		// benIsAuthor says whether the item still names ben afterwards.
		benIsAuthor bool
	}{
		{
			name: "own recipe in somebody else's household", visibility: "households",
			put: func(t *testing.T, anna, _, listID, recipeID uuid.UUID) uuid.UUID {
				return addBatch(t, anna, listID, recipeID)
			},
		},
		{
			name: "private recipe", visibility: "private",
			put: func(t *testing.T, anna, _, listID, recipeID uuid.UUID) uuid.UUID {
				return addBatch(t, anna, listID, recipeID)
			},
		},
		{
			name: "all three authors", visibility: "households",
			put: func(t *testing.T, anna, _, listID, recipeID uuid.UUID) uuid.UUID {
				id := addBatch(t, anna, listID, recipeID)
				check(t, anna, id)
				return id
			},
		},
		{
			name: "put on the list by somebody else, checked by the user", visibility: "households",
			put: func(t *testing.T, anna, ben, listID, recipeID uuid.UUID) uuid.UUID {
				id := addBatch(t, ben, listID, recipeID)
				check(t, anna, id)
				return id
			},
			benIsAuthor: true,
		},
	}
	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f := newFixture(t, pool, fmt.Sprintf("recipe-items-%d", i))
			listID := newList(t, pool, f.bens, "Supermarkt", false)
			recipeID := newRecipe(t, f.anna, tt.visibility)
			itemID := tt.put(t, f.anna, f.ben, listID, recipeID)
			// The same recipe in the household that goes with the account.
			addBatch(t, f.anna, f.listSolo, recipeID)
			bensRecipe := newRecipe(t, f.ben, "households")

			err := svc.Delete(ctx, f.anna, Request{
				Successors:     []Successor{{GroupID: f.wg, UserID: f.ben}},
				DeleteGroupIDs: []uuid.UUID{f.solo},
			})
			if err != nil {
				t.Fatalf("Delete() error = %v", err)
			}

			if n := count(t, pool, `SELECT count(*) FROM users WHERE id = $1`, f.anna); n != 0 {
				t.Error("user still exists")
			}
			if n := count(t, pool, `SELECT count(*) FROM recipes WHERE id = $1`, recipeID); n != 0 {
				t.Error("the user's recipe still exists")
			}
			if n := count(t, pool, `SELECT count(*) FROM recipes WHERE id = $1`, bensRecipe); n != 1 {
				t.Error("somebody else's recipe is gone")
			}
			// The item stays and loses the references only.
			var createdBy, updatedBy, checkedBy, itemRecipe *uuid.UUID
			err = pool.QueryRow(ctx, `SELECT created_by, updated_by, checked_by, recipe_id FROM items WHERE id = $1`, itemID).
				Scan(&createdBy, &updatedBy, &checkedBy, &itemRecipe)
			if err != nil {
				t.Fatalf("read item: %v", err)
			}
			if updatedBy != nil || checkedBy != nil || itemRecipe != nil {
				t.Errorf("updated_by = %v, checked_by = %v, recipe_id = %v, want all NULL", updatedBy, checkedBy, itemRecipe)
			}
			if tt.benIsAuthor != (createdBy != nil && *createdBy == f.ben) || (!tt.benIsAuthor && createdBy != nil) {
				t.Errorf("created_by = %v, want ben: %v", createdBy, tt.benIsAuthor)
			}
		})
	}
}

// TestDelete_otherPeopleInItems: an item often names several people, and the
// deletion of an account removes one of them from it. Each item here belongs
// to anna in one column only; the others point to ben and must stay.
func TestDelete_otherPeopleInItems(t *testing.T) {
	pool := dbtest.NewPool(t)
	ctx := context.Background()
	f := newFixture(t, pool, "others")
	listID := newList(t, pool, f.bens, "Supermarkt", false)
	newRecipe := func(author uuid.UUID) (id uuid.UUID) {
		err := pool.QueryRow(ctx, `INSERT INTO recipes (author_id, visibility, title, servings, locale)
			VALUES ($1, 'households', 'Lasagne', 4, 'de') RETURNING id`, author).Scan(&id)
		if err != nil {
			t.Fatalf("create recipe: %v", err)
		}
		return id
	}
	annasRecipe, bensRecipe := newRecipe(f.anna), newRecipe(f.ben)

	// The references of an item, in the order of these columns.
	columns := []string{"created_by", "updated_by", "checked_by", "recipe_id"}
	annas := []uuid.UUID{f.anna, f.anna, f.anna, annasRecipe}
	bens := []uuid.UUID{f.ben, f.ben, f.ben, bensRecipe}
	itemIDs := make([]uuid.UUID, len(columns))
	for i := range columns {
		refs := slices.Clone(bens)
		refs[i] = annas[i]
		itemIDs[i] = uuid.New()
		exec(t, pool, `INSERT INTO items (id, list_id, name, checked, checked_at, created_by, updated_by, checked_by, recipe_id)
			VALUES ($1, $2, 'Eier', true, now(), $3, $4, $5, $6)`, itemIDs[i], listID, refs[0], refs[1], refs[2], refs[3])
	}

	err := NewService(NewPostgresRepository(pool), nil).Delete(ctx, f.anna, Request{
		Successors:     []Successor{{GroupID: f.wg, UserID: f.ben}},
		DeleteGroupIDs: []uuid.UUID{f.solo},
	})
	if err != nil {
		t.Fatalf("Delete() error = %v", err)
	}

	for i, annasColumn := range columns {
		t.Run("only "+annasColumn, func(t *testing.T) {
			got := make([]*uuid.UUID, len(columns))
			err := pool.QueryRow(ctx, `SELECT created_by, updated_by, checked_by, recipe_id FROM items WHERE id = $1`, itemIDs[i]).
				Scan(&got[0], &got[1], &got[2], &got[3])
			if err != nil {
				t.Fatalf("read item: %v", err)
			}
			for j, column := range columns {
				switch {
				case j == i && got[j] != nil:
					t.Errorf("%s = %v, want NULL", column, got[j])
				case j != i && (got[j] == nil || *got[j] != bens[j]):
					t.Errorf("%s = %v, want ben's %v", column, got[j], bens[j])
				}
			}
		})
	}
}
