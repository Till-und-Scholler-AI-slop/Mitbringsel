// Package seed fills the development database with dummy data: a few users,
// groups, lists, items and recipes to try out sharing and live sync with. It writes
// through the same services as the server, so the data obeys every rule
// that real data does.
package seed

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"tuolino/internal/group"
	"tuolino/internal/item"
	"tuolino/internal/list"
	"tuolino/internal/platform/db/sqlcgen"
	"tuolino/internal/recipe"
	"tuolino/internal/user"
)

// clockNode is the node of the clock that stamps the seeded items. It is
// fixed because there is only ever one seed process.
const clockNode = "seed"

// Summary tells what Run has created.
type Summary struct {
	Users   []user.User
	Groups  int
	Lists   int
	Items   int
	Recipes int
	Saves   int
	Images  int
}

// seeder holds the services Run writes through.
type seeder struct {
	users   *user.Service
	groups  *group.Service
	invites *group.InviteService
	lists   *list.Service
	items   *item.Service
	recipes *recipe.Service
	images  *recipe.ImageService
	clock   *item.Clock
	// userIDs maps the email of a seed user to their ID.
	userIDs map[string]uuid.UUID
}

// Run replaces the seed data: it signs in the seed users, deletes every group
// they own and the seed recipes, and creates the groups, lists, items,
// recipes and saves from data.go again.
//
// The users are kept (the sign-in only refreshes them), so their IDs and
// sessions stay valid. Everything else in the database is left alone, apart
// from groups owned by a seed user, which Run cannot tell from earlier seed
// data. There is no transaction around the whole run: an aborted run leaves
// partial data behind, and running again cleans it up.
//
// The pictures of the recipes go into images, the folder the server reads
// them from. Those of an earlier run stay there until the cleanup of the
// server.
func Run(ctx context.Context, pool *pgxpool.Pool, images *recipe.ImageDir) (Summary, error) {
	s, err := newSeeder(pool, images)
	if err != nil {
		return Summary{}, err
	}

	var summary Summary
	if summary.Users, err = s.signInUsers(ctx); err != nil {
		return Summary{}, err
	}
	if err := s.deleteOwnedGroups(ctx); err != nil {
		return Summary{}, err
	}
	for _, spec := range groupSpecs {
		lists, items, err := s.createGroup(ctx, spec)
		if err != nil {
			return Summary{}, fmt.Errorf("seed group %q: %w", spec.Name, err)
		}
		summary.Groups++
		summary.Lists += lists
		summary.Items += items
	}
	if summary.Recipes, err = s.replaceRecipes(ctx); err != nil {
		return Summary{}, err
	}
	if summary.Images, err = s.addImages(ctx); err != nil {
		return Summary{}, err
	}
	if summary.Saves, err = s.saveRecipes(ctx); err != nil {
		return Summary{}, err
	}
	return summary, nil
}

// newSeeder wires the services by hand, like cmd/server/main.go does.
func newSeeder(pool *pgxpool.Pool, images *recipe.ImageDir) (*seeder, error) {
	queries := sqlcgen.New(pool)
	groupRepo := group.NewPostgresRepository(pool)
	lists := list.NewService(list.NewPostgresRepository(pool), groupRepo, nil)
	recipeRepo := recipe.NewPostgresRepository(pool)
	clock, err := item.NewClock(clockNode, time.Now)
	if err != nil {
		return nil, fmt.Errorf("create item clock: %w", err)
	}
	return &seeder{
		users:   user.NewService(user.NewPostgresRepository(queries), nil),
		groups:  group.NewService(groupRepo, nil),
		invites: group.NewInviteService(groupRepo, nil),
		lists:   lists,
		items:   item.NewService(item.NewPostgresRepository(pool), lists, nil),
		recipes: recipe.NewService(recipeRepo, nil),
		// 0: a few small pictures fit on any disk.
		images:  recipe.NewImageService(recipeRepo, images, 0),
		clock:   clock,
		userIDs: make(map[string]uuid.UUID),
	}, nil
}

// signInUsers creates the seed users, or refreshes them if they exist. The
// subject is the one the dev login uses, so logging in with the same email
// later gives the same user.
func (s *seeder) signInUsers(ctx context.Context) ([]user.User, error) {
	users := make([]user.User, 0, len(userSpecs))
	for _, spec := range userSpecs {
		u, err := s.users.SignIn(ctx, user.Identity{
			Subject: user.DevSubject(spec.Email),
			Email:   spec.Email,
			Name:    spec.Name,
		})
		if err != nil {
			return nil, fmt.Errorf("sign in %s: %w", spec.Email, err)
		}
		s.userIDs[spec.Email] = u.ID
		users = append(users, u)
	}
	return users, nil
}

// deleteOwnedGroups removes the groups the seed users own. Deleting a group
// also removes its members, invites, lists and items (ON DELETE CASCADE).
func (s *seeder) deleteOwnedGroups(ctx context.Context) error {
	for _, spec := range userSpecs {
		id := s.userIDs[spec.Email]
		groups, err := s.groups.List(ctx, id)
		if err != nil {
			return fmt.Errorf("list groups of %s: %w", spec.Email, err)
		}
		for _, g := range groups {
			if g.Role != group.RoleOwner {
				continue
			}
			if err := s.groups.Delete(ctx, id, g.ID); err != nil {
				return fmt.Errorf("delete group %q: %w", g.Name, err)
			}
		}
	}
	return nil
}

// createGroup creates one group with its members, lists and items and
// returns how many lists and items it made.
func (s *seeder) createGroup(ctx context.Context, spec groupSpec) (lists, items int, err error) {
	owner := s.userIDs[spec.Owner]
	created, err := s.groups.Create(ctx, owner, spec.Name)
	if err != nil {
		return 0, 0, fmt.Errorf("create group: %w", err)
	}

	for _, m := range spec.Members {
		if err := s.addMember(ctx, owner, created.ID, m); err != nil {
			return 0, 0, err
		}
	}

	for _, ls := range spec.Lists {
		n, err := s.createList(ctx, owner, created.ID, ls)
		if err != nil {
			return 0, 0, fmt.Errorf("seed list %q: %w", ls.Name, err)
		}
		lists++
		items += n
	}
	return lists, items, nil
}

// addMember brings a user into the group the way a person would: the owner
// creates an invite link, the user accepts it. The link is revoked right
// away, so no open invite stays behind.
func (s *seeder) addMember(ctx context.Context, owner, groupID uuid.UUID, m memberSpec) error {
	memberID := s.userIDs[m.Email]

	token, invite, err := s.invites.Create(ctx, owner, groupID)
	if err != nil {
		return fmt.Errorf("invite %s: %w", m.Email, err)
	}
	if _, err := s.invites.Accept(ctx, memberID, token); err != nil {
		return fmt.Errorf("accept invite of %s: %w", m.Email, err)
	}
	if err := s.invites.Revoke(ctx, owner, groupID, invite.ID); err != nil {
		return fmt.Errorf("revoke invite of %s: %w", m.Email, err)
	}

	// Accepting always makes a plain member; only the owner can promote.
	if m.Role != group.RoleMember {
		if err := s.groups.SetRole(ctx, owner, groupID, memberID, m.Role); err != nil {
			return fmt.Errorf("set role of %s: %w", m.Email, err)
		}
	}
	return nil
}

// createList creates the list and its items, then archives the list if the
// spec asks for it. The list is archived last, like a list that was in use
// before it was put away.
func (s *seeder) createList(ctx context.Context, owner, groupID uuid.UUID, spec listSpec) (int, error) {
	l, err := s.lists.Create(ctx, owner, groupID, spec.Name, spec.Icon)
	if err != nil {
		return 0, fmt.Errorf("create list: %w", err)
	}

	for _, is := range spec.Items {
		if err := s.createItem(ctx, owner, l.ID, is); err != nil {
			return 0, fmt.Errorf("item %q: %w", is.Name, err)
		}
	}

	if spec.Archived {
		if _, err := s.lists.Archive(ctx, owner, l.ID); err != nil {
			return 0, fmt.Errorf("archive list: %w", err)
		}
	}
	return len(spec.Items), nil
}

// createItem adds the item as the list owner and, if the spec names a
// member, lets that member check it off.
func (s *seeder) createItem(ctx context.Context, owner, listID uuid.UUID, spec itemSpec) error {
	// UUIDv7 like the frontend uses for items it creates offline.
	id, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("new item id: %w", err)
	}

	created, err := s.items.Create(ctx, owner, listID, spec.newItem(id), s.clock.Next())
	if err != nil {
		return fmt.Errorf("create: %w", err)
	}
	if spec.CheckedBy == "" {
		return nil
	}

	change := item.Change{Checked: item.Some(true)}
	if _, err := s.items.Update(ctx, s.userIDs[spec.CheckedBy], created.ID, change, s.clock.Next()); err != nil {
		return fmt.Errorf("check: %w", err)
	}
	return nil
}

// newItem converts the spec to what the item service takes, where a missing
// quantity, unit or note is a nil pointer.
func (i itemSpec) newItem(id uuid.UUID) item.NewItem {
	n := item.NewItem{ID: id, Name: i.Name}
	// i is a copy (value receiver), so taking the address of its fields
	// does not leak the shared spec.
	if i.Quantity > 0 {
		n.Quantity = &i.Quantity
	}
	if i.Unit != "" {
		n.Unit = &i.Unit
	}
	if i.Note != "" {
		n.Note = &i.Note
	}
	return n
}

// replaceRecipes deletes the recipes of recipeSpecs by their fixed IDs and
// creates them again, so every run starts from the content in data.go.
// Other recipes of the seed users stay. It returns how many it created.
func (s *seeder) replaceRecipes(ctx context.Context) (int, error) {
	for _, spec := range recipeSpecs {
		// ErrNotFound: the first run, or the recipe was deleted by hand.
		err := s.recipes.Delete(ctx, s.userIDs[spec.Author], spec.ID)
		if err != nil && !errors.Is(err, recipe.ErrNotFound) {
			return 0, fmt.Errorf("delete recipe %q: %w", spec.Content.Title, err)
		}
	}
	for _, spec := range recipeSpecs {
		in := recipe.NewRecipe{ID: spec.ID, Content: spec.Content}
		if _, _, err := s.recipes.Create(ctx, s.userIDs[spec.Author], in); err != nil {
			return 0, fmt.Errorf("create recipe %q: %w", spec.Content.Title, err)
		}
	}
	return len(recipeSpecs), nil
}

// addImages uploads the pictures of recipeSpecs. The recipes are new, so
// none has an image yet (BaseSeq 0). It returns how many it uploaded.
func (s *seeder) addImages(ctx context.Context) (int, error) {
	n := 0
	for _, spec := range recipeSpecs {
		if spec.Image == nil {
			continue
		}
		in := recipe.NewImage{Crop: spec.Image.Crop}
		var err error
		if in.ID, err = uuid.NewV7(); err != nil {
			return 0, fmt.Errorf("new image id: %w", err)
		}
		if in.Large, in.Preview, err = spec.Image.files(); err != nil {
			return 0, fmt.Errorf("draw image of %q: %w", spec.Content.Title, err)
		}
		if _, err := s.images.Put(ctx, s.userIDs[spec.Author], spec.ID, in); err != nil {
			return 0, fmt.Errorf("image of %q: %w", spec.Content.Title, err)
		}
		n++
	}
	return n, nil
}

// saveRecipes saves the recipes of saveSpecs. replaceRecipes deleted their
// earlier saves with the recipes (ON DELETE CASCADE), so each save is new
// and its time is the time of this run. It returns how many it saved.
func (s *seeder) saveRecipes(ctx context.Context) (int, error) {
	for _, spec := range saveSpecs {
		if err := s.recipes.Save(ctx, s.userIDs[spec.User], spec.Recipe); err != nil {
			return 0, fmt.Errorf("save recipe %s for %s: %w", spec.Recipe, spec.User, err)
		}
	}
	return len(saveSpecs), nil
}
