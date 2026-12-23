package item

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"tuolino/internal/account"
	"tuolino/internal/group"
	"tuolino/internal/list"
	"tuolino/internal/recipe"
)

// sharedHome is a household whose three items belong to everybody in some
// way, so every deletion below has to touch all of them.
type sharedHome struct {
	// anna owns the household, and ben is an admin. carl and dora have left.
	anna, ben, carl, dora uuid.UUID
	groupID, listID       uuid.UUID
	// recipeID is dora's recipe, which the items came from. It has an image,
	// and ben has a copy of it.
	recipeID uuid.UUID
	// items were added and last changed by carl and checked by ben. In the
	// table and by server_seq, they are in the reverse order of their IDs, so
	// a cascade starts at the other end than whoever goes by ID.
	items   []Item
	itemIDs []uuid.UUID
}

func (d batchDB) sharedHome(t *testing.T) sharedHome {
	t.Helper()
	user := func(name string) uuid.UUID { return newTestUser(t, d.pool, name+"-"+uuid.NewString()) }
	h := sharedHome{anna: user("anna"), ben: user("ben"), carl: user("carl"), dora: user("dora")}
	h.groupID, h.listID = d.household(t, h.anna, h.ben, h.carl, h.dora)
	h.recipeID = d.recipe(t, h.dora, "households", "Lasagne")
	d.exec(t, `INSERT INTO recipe_images (recipe_id, image_id, file_id, width, height, focus_x, focus_y, zoom)
		VALUES ($1, gen_random_uuid(), gen_random_uuid(), 800, 600, 0.5, 0.5, 1)`, h.recipeID)
	d.exec(t, `UPDATE recipes SET copied_from_id = $2 WHERE id = $1`,
		d.recipe(t, h.ben, "private", "Bens Lasagne"), h.recipeID)

	for _, name := range []string{"Mehl", "Milch", "Brot"} {
		it := d.create(t, h.carl, h.listID, name)
		h.items = append(h.items, it)
		h.itemIDs = append(h.itemIDs, it.ID)
	}
	for _, id := range slices.Backward(h.itemIDs) {
		d.exec(t, `UPDATE items SET recipe_id = $2, checked = true, checked_at = now(), checked_by = $3,
			server_seq = nextval('change_seq') WHERE id = $1`, id, h.recipeID, h.ben)
	}
	d.exec(t, `UPDATE group_members SET role = 'admin' WHERE group_id = $1 AND user_id = $2`, h.groupID, h.ben)
	d.exec(t, `DELETE FROM group_members WHERE group_id = $1 AND user_id = ANY($2)`, h.groupID, []uuid.UUID{h.carl, h.dora})
	return h
}

// isGone reports whether err is the answer to a request whose target, or the
// account behind it, was deleted a moment before.
func isGone(err error) bool {
	for _, gone := range []error{ErrNotFound, ErrListNotFound, list.ErrNotFound, group.ErrNotFound, recipe.ErrNotFound, account.ErrNotFound} {
		if errors.Is(err, gone) {
			return true
		}
	}
	return false
}

// TestLockOrder_deletions lets every deletion that changes several items meet
// every other one and every write of items (#536). TestLockOrder has the
// writes against the deletions inside one household; here the deletions come
// from outside, too: a recipe, and the accounts of people who have left. They
// do not lock the household, so only the order of the items is left to keep
// them apart.
func TestLockOrder_deletions(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	groups := group.NewService(d.groups, nil)
	accounts := account.NewService(account.NewPostgresRepository(d.pool), nil)
	recipes := recipe.NewService(recipe.NewPostgresRepository(d.pool), nil)
	clock := func() HLC { return mustHLC(t, time.Now(), 0, "anna") }

	type operation struct {
		name string
		// annaAlone is set if ben has to leave the household before: only
		// then does it go with anna's account.
		annaAlone bool
		run       func(h sharedHome) error
		// left counts what must be gone afterwards, if it is a deletion.
		left func(h sharedHome) (sql string, id uuid.UUID)
	}
	deleteAccount := func(name string, of func(h sharedHome) uuid.UUID) operation {
		return operation{
			name: name,
			run:  func(h sharedHome) error { return accounts.Delete(ctx, of(h), account.Request{}) },
			left: func(h sharedHome) (string, uuid.UUID) { return `SELECT count(*) FROM users WHERE id = $1`, of(h) },
		}
	}
	operations := []operation{
		{name: "update item", run: func(h sharedHome) error {
			_, err := d.svc.Update(ctx, h.anna, h.items[1].ID, Change{Checked: Some(false)}, clock())
			return err
		}},
		{name: "delete item", run: func(h sharedHome) error {
			_, err := d.svc.Delete(ctx, h.anna, h.items[1].ID)
			return err
		}},
		{name: "remove checked", run: func(h sharedHome) error {
			_, err := d.svc.RemoveChecked(ctx, h.anna, h.listID, h.itemIDs)
			return err
		}},
		{name: "batch", run: func(h sharedHome) error {
			batch := Batch{RecipeID: h.recipeID}
			for _, it := range slices.Backward(h.items) {
				batch.Updates = append(batch.Updates, raiseTo(t, it, 700))
			}
			_, err := d.svc.AddBatch(ctx, h.anna, h.listID, batch, clock())
			return err
		}},
		{
			name: "delete recipe",
			run:  func(h sharedHome) error { return recipes.Delete(ctx, h.dora, h.recipeID) },
			left: func(h sharedHome) (string, uuid.UUID) {
				return `SELECT count(*) FROM recipes WHERE id = $1`, h.recipeID
			},
		},
		{
			name: "delete list",
			run:  func(h sharedHome) error { return d.lists.Delete(ctx, h.anna, h.listID) },
			left: func(h sharedHome) (string, uuid.UUID) { return `SELECT count(*) FROM lists WHERE id = $1`, h.listID },
		},
		{
			name: "delete household",
			run:  func(h sharedHome) error { return groups.Delete(ctx, h.anna, h.groupID) },
			left: func(h sharedHome) (string, uuid.UUID) { return `SELECT count(*) FROM groups WHERE id = $1`, h.groupID },
		},
		deleteAccount("delete account of a member", func(h sharedHome) uuid.UUID { return h.ben }),
		deleteAccount("delete account of a former member", func(h sharedHome) uuid.UUID { return h.carl }),
		deleteAccount("delete account of the recipe's author", func(h sharedHome) uuid.UUID { return h.dora }),
		{
			// No item names anna, so they are only locked because their
			// household goes with the account.
			name:      "delete account with its household",
			annaAlone: true,
			run: func(h sharedHome) error {
				err := accounts.Delete(ctx, h.anna, account.Request{DeleteGroupIDs: []uuid.UUID{h.groupID}})
				if errors.Is(err, account.ErrOutdated) {
					// The household was deleted a moment before. The app shows
					// what is left, and anna confirms again.
					err = accounts.Delete(ctx, h.anna, account.Request{})
				}
				return err
			},
			left: func(h sharedHome) (string, uuid.UUID) {
				return `SELECT count(*) FROM users WHERE id = $1`, h.anna
			},
		},
	}

	for _, first := range operations {
		for _, second := range operations {
			if first.name == second.name || first.left == nil && second.left == nil {
				continue
			}
			t.Run(first.name+", then "+second.name, func(t *testing.T) {
				h := d.sharedHome(t)
				if first.annaAlone || second.annaAlone {
					d.exec(t, `DELETE FROM group_members WHERE group_id = $1 AND user_id = $2`, h.groupID, h.ben)
				}
				d.pub.take()
				errs := d.overlap(ctx, t, lockItem, h.items[1].ID,
					func() error { return first.run(h) }, func() error { return second.run(h) })
				errFirst, errSecond := errs[0], errs[1]
				if errFirst != nil {
					t.Errorf("%s: error = %v, want none", first.name, errFirst)
				}
				if errSecond != nil && !isGone(errSecond) {
					t.Errorf("%s: error = %v, want none or not found", second.name, errSecond)
				}
				// A write of items that succeeded is announced once, and one
				// that came too late not at all.
				want := 0
				if first.left == nil || second.left == nil && errSecond == nil {
					want = 1
				}
				if _, activities := d.pub.take(); len(activities) != want {
					t.Errorf("%d activities published, want %d", len(activities), want)
				}
				for _, op := range []operation{first, second} {
					if op.left == nil {
						continue
					}
					if sql, id := op.left(h); d.count(t, sql, id) != 0 {
						t.Errorf("%s: it is still there", op.name)
					}
				}
			})
		}
	}
}

// TestLockOrder_move needs three requests at once: an item moves to a list,
// that list is deleted, and so is a recipe with items in both lists. The move
// has to lock its target before the item. Otherwise it holds the item and
// waits for the list, whose deletion waits for an item of the recipe, whose
// deletion waits for the item of the move.
func TestLockOrder_move(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	recipes := recipe.NewService(recipe.NewPostgresRepository(d.pool), nil)
	h := d.sharedHome(t)
	target, err := d.lists.Create(ctx, h.anna, h.groupID, "Drogerie", "")
	if err != nil {
		t.Fatal(err)
	}
	d.exec(t, `UPDATE items SET list_id = $2 WHERE id = $1`, h.items[0].ID, target.ID)

	errs := d.overlap(ctx, t, lockItem, h.items[1].ID,
		func() error {
			_, err := d.svc.Update(ctx, h.anna, h.items[1].ID, Change{ListID: Some(target.ID)}, mustHLC(t, time.Now(), 0, "anna"))
			return err
		},
		func() error { return recipes.Delete(ctx, h.dora, h.recipeID) },
		func() error { return d.lists.Delete(ctx, h.anna, target.ID) })
	if err := errors.Join(errs...); err != nil {
		t.Errorf("move, recipe, list: errors = %v, want none", errs)
	}
	if n := d.count(t, `SELECT count(*) FROM items WHERE id = ANY($1)`, h.itemIDs); n != 1 {
		t.Errorf("%d items are left, want only the one in the other list", n)
	}
}

// TestLockOrder_saves: two people who saved each other's recipes, but share no
// household, delete their accounts at once.
func TestLockOrder_saves(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	accounts := account.NewService(account.NewPostgresRepository(d.pool), nil)
	anna, ben := newTestUser(t, d.pool, "anna"), newTestUser(t, d.pool, "ben")
	annas, bens := d.recipe(t, anna, "households", "Lasagne"), d.recipe(t, ben, "households", "Pizza")
	d.exec(t, `INSERT INTO recipe_saves (user_id, recipe_id) VALUES ($1, $2), ($3, $4)`, anna, bens, ben, annas)

	errs := d.overlap(ctx, t, lockSave, annas,
		func() error { return accounts.Delete(ctx, anna, account.Request{}) },
		func() error { return accounts.Delete(ctx, ben, account.Request{}) })
	errAnna, errBen := errs[0], errs[1]
	if errAnna != nil || errBen != nil {
		t.Errorf("errors = %v and %v, want none", errAnna, errBen)
	}
	if n := d.count(t, `SELECT count(*) FROM users`); n != 0 {
		t.Errorf("%d users are left, want none", n)
	}
}

// TestLockOrder_tombstones is the same for the cleanup job, which deletes old
// tombstones in all households at once.
func TestLockOrder_tombstones(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	accounts := account.NewService(account.NewPostgresRepository(d.pool), nil)
	recipes := recipe.NewService(recipe.NewPostgresRepository(d.pool), nil)
	cutoff := time.Now().Add(-time.Hour)
	cleanup := func() error {
		_, err := d.repo.DeleteTombstones(ctx, cutoff)
		return err
	}

	for name, run := range map[string]func(h sharedHome) error{
		"recipe":  func(h sharedHome) error { return recipes.Delete(ctx, h.dora, h.recipeID) },
		"list":    func(h sharedHome) error { return d.lists.Delete(ctx, h.anna, h.listID) },
		"account": func(h sharedHome) error { return accounts.Delete(ctx, h.carl, account.Request{}) },
	} {
		for _, cleanupFirst := range []bool{true, false} {
			order := name + " before cleanup"
			if cleanupFirst {
				order = "cleanup before " + name
			}
			t.Run(order, func(t *testing.T) {
				h := d.sharedHome(t)
				for _, id := range slices.Backward(h.itemIDs) {
					d.exec(t, `UPDATE items SET deleted_at = $2 WHERE id = $1`, id, cutoff.Add(-time.Hour))
				}
				first, second := func() error { return run(h) }, cleanup
				if cleanupFirst {
					first, second = second, first
				}
				errs := d.overlap(ctx, t, lockItem, h.items[1].ID, first, second)
				errFirst, errSecond := errs[0], errs[1]
				if errFirst != nil || errSecond != nil {
					t.Errorf("errors = %v and %v, want none", errFirst, errSecond)
				}
				if n := d.count(t, `SELECT count(*) FROM items WHERE id = ANY($1)`, h.itemIDs); n != 0 {
					t.Errorf("%d tombstones are left, want none", n)
				}
			})
		}
	}
}

// TestLockOrder_household lets the writes that lock a list or an invite meet
// the deletion of the household and of the account that makes them.
func TestLockOrder_household(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	groups := group.NewService(d.groups, nil)
	invites := group.NewInviteService(d.groups, nil)
	accounts := account.NewService(account.NewPostgresRepository(d.pool), nil)

	writes := []struct {
		name string
		run  func(h sharedHome) error
		// locksList is set if it changes the list it is about.
		locksList bool
	}{
		{name: "rename list", locksList: true, run: func(h sharedHome) error {
			_, err := d.lists.Update(ctx, h.ben, h.listID, "Drogerie", "")
			return err
		}},
		{name: "archive list", locksList: true, run: func(h sharedHome) error {
			_, err := d.lists.Archive(ctx, h.ben, h.listID)
			return err
		}},
		{name: "delete list", locksList: true, run: func(h sharedHome) error {
			return d.lists.Delete(ctx, h.ben, h.listID)
		}},
		{name: "create list", run: func(h sharedHome) error {
			_, err := d.lists.Create(ctx, h.ben, h.groupID, "Markt", "")
			return err
		}},
		{name: "create invite", run: func(h sharedHome) error {
			_, _, err := invites.Create(ctx, h.ben, h.groupID)
			return err
		}},
	}

	for _, w := range writes {
		if w.locksList {
			t.Run(w.name+" before the household is deleted", func(t *testing.T) {
				h := d.sharedHome(t)
				errs := d.overlap(ctx, t, lockList, h.listID,
					func() error { return w.run(h) }, func() error { return groups.Delete(ctx, h.anna, h.groupID) })
				errWrite, errDelete := errs[0], errs[1]
				if errWrite != nil || errDelete != nil {
					t.Errorf("write error = %v, delete error = %v, want none", errWrite, errDelete)
				}
			})
		}
		t.Run(w.name+" after the household is deleted", func(t *testing.T) {
			h := d.sharedHome(t)
			errs := d.overlap(ctx, t, lockItem, h.items[1].ID,
				func() error { return groups.Delete(ctx, h.anna, h.groupID) }, func() error { return w.run(h) })
			errDelete, errWrite := errs[0], errs[1]
			if errDelete != nil {
				t.Errorf("delete error = %v, want none", errDelete)
			}
			if !isGone(errWrite) {
				t.Errorf("write error = %v, want not found", errWrite)
			}
		})
		t.Run(w.name+" waits for the account before it locks the household", func(t *testing.T) {
			h := d.sharedHome(t)
			errs := d.overlap(ctx, t, lockUser, h.ben,
				func() error { return accounts.Delete(ctx, h.ben, account.Request{}) }, func() error { return w.run(h) })
			errDelete, errWrite := errs[0], errs[1]
			if errDelete != nil {
				t.Errorf("delete error = %v, want none", errDelete)
			}
			if !isGone(errWrite) {
				t.Errorf("write error = %v, want not found", errWrite)
			}
		})
	}
}

// TestLockOrder_acceptInvite: whoever accepts an invite waits for their own
// account before they lock the household.
func TestLockOrder_acceptInvite(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	groups := group.NewService(d.groups, nil)
	invites := group.NewInviteService(d.groups, nil)
	accounts := account.NewService(account.NewPostgresRepository(d.pool), nil)
	invite := func(t *testing.T, owner, groupID uuid.UUID) (token string) {
		t.Helper()
		token, _, err := invites.Create(ctx, owner, groupID)
		if err != nil {
			t.Fatalf("create invite: %v", err)
		}
		return token
	}

	// It takes three. Uma accepts an invite to the second household on one
	// device and deletes her account on another. Olaf, a member of both
	// households, deletes his account, too. If accepting locked the household
	// first, it would hold the second one and wait for uma, whose deletion
	// waits for the first household, which olaf's deletion holds while it
	// waits for the second.
	t.Run("while two accounts are deleted", func(t *testing.T) {
		user := func(name string) uuid.UUID { return newTestUser(t, d.pool, name+"-"+uuid.NewString()) }
		anna, uma, olaf := user("anna"), user("uma"), user("olaf")
		firstID, _ := d.household(t, anna, olaf)
		secondID, _ := d.household(t, anna, olaf)
		// Olaf's deletion locks his households by ID.
		if secondID.String() < firstID.String() {
			firstID, secondID = secondID, firstID
		}
		if err := d.groups.AddMember(ctx, firstID, uma, group.RoleMember); err != nil {
			t.Fatal(err)
		}
		token := invite(t, anna, secondID)

		errs := d.overlap(ctx, t, lockGroup, firstID,
			func() error { return accounts.Delete(ctx, olaf, account.Request{}) },
			func() error { return accounts.Delete(ctx, uma, account.Request{}) },
			func() error {
				_, err := invites.Accept(ctx, uma, token)
				return err
			})
		errOlaf, errUma, errAccept := errs[0], errs[1], errs[2]
		if errOlaf != nil || errUma != nil {
			t.Errorf("delete errors = %v and %v, want none", errOlaf, errUma)
		}
		if !errors.Is(errAccept, group.ErrNotFound) {
			t.Errorf("accept error = %v, want %v", errAccept, group.ErrNotFound)
		}
	})

	t.Run("after the household is deleted", func(t *testing.T) {
		h := d.sharedHome(t)
		token := invite(t, h.anna, h.groupID)
		errs := d.overlap(ctx, t, lockItem, h.items[1].ID,
			func() error { return groups.Delete(ctx, h.anna, h.groupID) },
			func() error {
				_, err := invites.Accept(ctx, h.carl, token)
				return err
			})
		errDelete, errAccept := errs[0], errs[1]
		if errDelete != nil {
			t.Errorf("delete error = %v, want none", errDelete)
		}
		if !errors.Is(errAccept, group.ErrNotFound) {
			t.Errorf("accept error = %v, want %v", errAccept, group.ErrNotFound)
		}
	})
}

// TestLockOrder_recipeImage: removing the image of a recipe locks one row and
// waits for nothing else, so it cannot get in the way of a deletion.
func TestLockOrder_recipeImage(t *testing.T) {
	d := newBatchDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*batchTimeout)
	defer cancel()
	repo := recipe.NewPostgresRepository(d.pool)
	accounts := account.NewService(account.NewPostgresRepository(d.pool), nil)

	for name, del := range map[string]func(h sharedHome) error{
		"recipe":  func(h sharedHome) error { return recipe.NewService(repo, nil).Delete(ctx, h.dora, h.recipeID) },
		"account": func(h sharedHome) error { return accounts.Delete(ctx, h.dora, account.Request{}) },
	} {
		for _, removeFirst := range []bool{true, false} {
			order := name + " before image"
			if removeFirst {
				order = "image before " + name
			}
			t.Run(order, func(t *testing.T) {
				h := d.sharedHome(t)
				state, err := repo.ImageState(ctx, h.recipeID)
				if err != nil {
					t.Fatal(err)
				}
				var removed bool
				remove := func() (err error) {
					removed, err = repo.RemoveImage(ctx, h.recipeID, state.Seq)
					return err
				}
				first, second := func() error { return del(h) }, remove
				if removeFirst {
					first, second = second, first
				}
				errs := d.overlap(ctx, t, lockImage, h.recipeID, first, second)
				errFirst, errSecond := errs[0], errs[1]
				if errFirst != nil || errSecond != nil {
					t.Errorf("errors = %v and %v, want none", errFirst, errSecond)
				}
				if removed != removeFirst {
					t.Errorf("image removed = %t, want %t", removed, removeFirst)
				}
				var gone uuid.UUID
				err = d.pool.QueryRow(ctx, `SELECT id FROM recipes WHERE id = $1`, h.recipeID).Scan(&gone)
				if !errors.Is(err, pgx.ErrNoRows) {
					t.Errorf("recipe after the deletion: error = %v, want no row", err)
				}
			})
		}
	}
}
