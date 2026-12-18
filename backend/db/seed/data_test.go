package seed

import (
	"testing"
	"unicode/utf8"

	"github.com/google/uuid"

	"tuolino/internal/group"
	"tuolino/internal/item"
	"tuolino/internal/list"
	"tuolino/internal/recipe"
)

// TestData checks the seed data without a database, so a typo in data.go
// (a name over the limit, an unknown user) fails fast and also with -short.
func TestData(t *testing.T) {
	known := make(map[string]bool)
	for _, u := range userSpecs {
		known[u.Email] = true
	}

	units := make(map[item.Unit]bool)
	activeItems := 0
	for _, g := range groupSpecs {
		if n := utf8.RuneCountInString(g.Name); n > group.MaxNameLength {
			t.Errorf("group %q has %d characters, limit is %d", g.Name, n, group.MaxNameLength)
		}

		members := map[string]bool{g.Owner: true}
		if !known[g.Owner] {
			t.Errorf("group %q: owner %s is not a seed user", g.Name, g.Owner)
		}
		for _, m := range g.Members {
			members[m.Email] = true
			if !known[m.Email] {
				t.Errorf("group %q: member %s is not a seed user", g.Name, m.Email)
			}
			if m.Role != group.RoleMember && m.Role != group.RoleAdmin {
				t.Errorf("group %q: member %s has role %q, want member or admin", g.Name, m.Email, m.Role)
			}
		}

		for _, l := range g.Lists {
			if n := utf8.RuneCountInString(l.Name); n > list.MaxNameLength {
				t.Errorf("list %q has %d characters, limit is %d", l.Name, n, list.MaxNameLength)
			}
			for _, it := range l.Items {
				if !l.Archived {
					activeItems++
				}
				if it.Unit != "" {
					units[it.Unit] = true
				}
				if n := utf8.RuneCountInString(it.Name); n == 0 || n > item.MaxNameLength {
					t.Errorf("item %q has %d characters, limit is %d", it.Name, n, item.MaxNameLength)
				}
				if n := utf8.RuneCountInString(it.Note); n > item.MaxNoteLength {
					t.Errorf("note of %q has %d characters, limit is %d", it.Name, n, item.MaxNoteLength)
				}
				if it.Unit != "" && !it.Unit.Valid() {
					t.Errorf("item %q: unknown unit %q", it.Name, it.Unit)
				}
				if it.Quantity < 0 || it.Quantity > item.MaxQuantity {
					t.Errorf("item %q: quantity %v out of range", it.Name, it.Quantity)
				}
				if it.CheckedBy != "" && !members[it.CheckedBy] {
					t.Errorf("item %q is checked by %s, who is not in group %q", it.Name, it.CheckedBy, g.Name)
				}
			}
		}
	}

	if activeItems != wantActiveItems {
		t.Errorf("%d items on active lists, want %d", activeItems, wantActiveItems)
	}
	for _, u := range []item.Unit{item.UnitPiece, item.UnitGram, item.UnitKilogram, item.UnitMilliliter, item.UnitLiter, item.UnitPack} {
		if !units[u] {
			t.Errorf("no item uses the unit %q", u)
		}
	}

	// The content itself is checked by the service when TestRun creates
	// the recipes; here only what the service cannot know.
	ids := make(map[string]bool)
	titleAtLimit := false
	for _, r := range recipeSpecs {
		if !known[r.Author] {
			t.Errorf("recipe %q: author %s is not a seed user", r.Content.Title, r.Author)
		}
		if ids[r.ID.String()] {
			t.Errorf("recipe %q: ID %s is used twice", r.Content.Title, r.ID)
		}
		ids[r.ID.String()] = true
		if utf8.RuneCountInString(r.Content.Title) == recipe.MaxTitleLength {
			titleAtLimit = true
		}
	}
	if !titleAtLimit {
		t.Errorf("no recipe title has exactly %d characters", recipe.MaxTitleLength)
	}
	// Whether the user may read the recipe is checked by the service when
	// TestRun saves it.
	authors := make(map[uuid.UUID]string)
	for _, r := range recipeSpecs {
		authors[r.ID] = r.Author
	}
	for _, sv := range saveSpecs {
		author, ok := authors[sv.Recipe]
		switch {
		case !known[sv.User]:
			t.Errorf("save of %s: user %s is not a seed user", sv.Recipe, sv.User)
		case !ok:
			t.Errorf("save by %s: recipe %s is not a seed recipe", sv.User, sv.Recipe)
		case author == sv.User:
			t.Errorf("save by %s: recipe %s is their own", sv.User, sv.Recipe)
		}
	}
}
