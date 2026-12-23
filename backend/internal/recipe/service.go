package recipe

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"

	"github.com/google/uuid"
)

// Service holds the rules for recipes. Every method takes the acting user
// (actor) and checks what they may do, so a handler cannot forget it. There
// is no publisher: recipes send no live events and no activity (#285, N5).
type Service struct {
	repo   Repository
	images ImageCopier
}

// ImageCopier copies the files of an image. *ImageService satisfies it.
type ImageCopier interface {
	CopyFiles(ctx context.Context, actor, recipeID, imageID uuid.UUID) (CopiedFiles, error)
}

// NewService returns a service backed by the given repository. images may be
// nil; copies of recipes then come without their image.
func NewService(repo Repository, images ImageCopier) *Service {
	return &Service{repo: repo, images: images}
}

// Create stores a new recipe of the actor. created is false if the actor
// already stored a recipe with this ID (a repeated request after a lost
// answer): then the stored recipe comes back unchanged, whatever was sent
// this time. An ID of another user's recipe gives ErrIDTaken. A copy
// (in.CopiedFromID) counts like any other recipe; its link is stored only
// if the actor may read the original and did not write it. With
// in.CopyImage it gets its own copy of the original's image if that is
// possible; if not, the recipe is stored without one, and that is no error.
func (s *Service) Create(ctx context.Context, actor uuid.UUID, in NewRecipe) (rec Recipe, created bool, err error) {
	content, err := normalizeContent(in.Content)
	if err != nil {
		return Recipe{}, false, err
	}
	wantsImage := in.CopyImage != nil && in.CopiedFromID != uuid.Nil
	if wantsImage && !in.CopyImage.Crop.valid() {
		return Recipe{}, false, fmt.Errorf("%w: crop %+v", ErrImageInvalid, in.CopyImage.Crop)
	}
	id := in.ID
	if id == uuid.Nil {
		if id, err = uuid.NewV7(); err != nil {
			return Recipe{}, false, fmt.Errorf("new recipe ID: %w", err)
		}
	}

	// Requests at the same moment can all pass this check, so k of them
	// can exceed the limit by up to k-1; the rate limits keep k small. The
	// limit only keeps the table small, so that is not worth a lock (like
	// group.MaxOwnedGroups).
	count, err := s.repo.CountByAuthor(ctx, actor)
	if err != nil {
		return Recipe{}, false, fmt.Errorf("count recipes: %w", err)
	}
	if count >= MaxRecipesPerUser {
		// The repeat of a create that got stored is no new recipe, so the
		// limit does not apply to it.
		if rec, err := s.repeatedCreate(ctx, actor, id); !errors.Is(err, ErrNotFound) {
			return rec, false, err
		}
		return Recipe{}, false, ErrTooManyRecipes
	}

	// The files are copied before the transaction, so that it does not wait
	// for the disk. Whatever goes wrong after that, DeleteOrphans finds
	// them.
	var files *CopiedFiles
	if wantsImage {
		// Copy nothing for a repeated create: its recipe is stored already.
		if rec, err := s.repeatedCreate(ctx, actor, id); !errors.Is(err, ErrNotFound) {
			return rec, false, err
		}
		files = s.copyImageFiles(ctx, actor, id, in.CopiedFromID, in.CopyImage.OriginalID)
	}

	// One transaction: a recipe without its ingredients must never be
	// stored, and neither one whose image comes later: a repeated create
	// could not tell that it is still missing.
	insert := func(copiedFrom uuid.UUID) error {
		return s.repo.InTx(ctx, func(tx Repository) error {
			if err := tx.Insert(ctx, id, actor, copiedFrom, content); err != nil {
				return err
			}
			if err := tx.ReplaceIngredients(ctx, id, content.Ingredients); err != nil {
				return err
			}
			if files == nil || copiedFrom == uuid.Nil {
				return nil
			}
			// false: the original or its image is gone since. The recipe
			// is stored all the same.
			if _, err := tx.InsertImageCopy(ctx, id, actor, copiedFrom, *in.CopyImage, *files); err != nil {
				return fmt.Errorf("copy image: %w", err)
			}
			return nil
		})
	}
	err = insert(in.CopiedFromID)
	if errors.Is(err, errOriginalGone) {
		// Like any original that is gone, the copy is stored without its
		// link instead of failing (contract). The failed insert aborted
		// its transaction, so this is a new one.
		err = insert(uuid.Nil)
	}
	if errors.Is(err, ErrIDTaken) {
		rec, err := s.repeatedCreate(ctx, actor, id)
		if errors.Is(err, ErrNotFound) {
			// Deleted right after the conflict: still not a new recipe.
			err = ErrIDTaken
		}
		return rec, false, err
	}
	if err != nil {
		return Recipe{}, false, fmt.Errorf("insert recipe: %w", err)
	}
	// The read runs after the commit, in a transaction of its own. If
	// another device deletes the recipe in between, it answers ErrNotFound
	// although the create succeeded; that is rare, and the end state is
	// right: the recipe is gone.
	rec, err = s.repo.GetReadable(ctx, actor, id)
	if err != nil {
		return Recipe{}, false, fmt.Errorf("read new recipe: %w", err)
	}
	return rec, true, nil
}

// copyImageFiles copies the files of the original's image for the new recipe
// id. nil means there is no copy: the recipe is more important than its
// image, so whatever goes wrong here is no error of Create.
func (s *Service) copyImageFiles(ctx context.Context, actor, id, original, imageID uuid.UUID) *CopiedFiles {
	if s.images == nil {
		return nil
	}
	files, err := s.images.CopyFiles(ctx, actor, original, imageID)
	switch {
	case err == nil:
		return &files
	case errors.Is(err, ErrImageNotFound), errors.Is(err, ErrImageNoSpace):
		// Nothing is broken: the original changed since the user saw it, or
		// the space guard has logged it.
	default:
		slog.Error("recipes: a copy is stored without its image", "recipe", id, "original", original, "error", err)
	}
	return nil
}

// repeatedCreate returns the stored recipe if the actor wrote the recipe
// with this ID, ErrIDTaken if someone else did, and ErrNotFound if there is
// none.
func (s *Service) repeatedCreate(ctx context.Context, actor, id uuid.UUID) (Recipe, error) {
	author, err := s.repo.AuthorOf(ctx, id)
	if errors.Is(err, ErrNotFound) {
		return Recipe{}, ErrNotFound
	}
	if err != nil {
		return Recipe{}, fmt.Errorf("author of recipe: %w", err)
	}
	if author != actor {
		return Recipe{}, ErrIDTaken
	}
	rec, err := s.repo.GetReadable(ctx, actor, id)
	if err != nil {
		return Recipe{}, fmt.Errorf("read stored recipe: %w", err)
	}
	return rec, nil
}

// Get returns one recipe as the actor sees it. A recipe the actor may not
// read gives ErrNotFound, like one that does not exist.
func (s *Service) Get(ctx context.Context, actor, id uuid.UUID) (Recipe, error) {
	rec, err := s.repo.GetReadable(ctx, actor, id)
	if err != nil && !errors.Is(err, ErrNotFound) {
		return Recipe{}, fmt.Errorf("get recipe: %w", err)
	}
	return rec, err
}

// GetMany returns the recipes with these IDs as the actor sees them,
// ordered by ID. Duplicates count once; then there must be 1 to
// MaxRecipesPerFetch IDs, otherwise the error is ErrInvalidIDs. A recipe
// that does not exist or that the actor may not read is left out, without
// an error. The result is never nil.
func (s *Service) GetMany(ctx context.Context, actor uuid.UUID, ids []uuid.UUID) ([]Recipe, error) {
	// Sorting puts duplicates next to each other, and slices.Compact then
	// drops all but the first of each run. A UUID is an array of bytes, so
	// it is compared byte by byte, the order PostgreSQL uses for uuid too.
	ids = slices.Clone(ids)
	slices.SortFunc(ids, func(a, b uuid.UUID) int { return bytes.Compare(a[:], b[:]) })
	ids = slices.Compact(ids)
	if len(ids) == 0 || len(ids) > MaxRecipesPerFetch {
		return nil, ErrInvalidIDs
	}
	recs, err := s.repo.GetManyReadable(ctx, actor, ids)
	if err != nil {
		return nil, fmt.Errorf("get recipes: %w", err)
	}
	return recs, nil
}

// Collection returns the actor's collection, complete and newest first: no
// paging and no delta, the client compares ServerSeq per recipe (ADR 0006).
// The result is never nil.
func (s *Service) Collection(ctx context.Context, actor uuid.UUID) ([]Summary, error) {
	out, err := s.repo.Collection(ctx, actor)
	if err != nil {
		return nil, fmt.Errorf("recipe collection: %w", err)
	}
	return out, nil
}

// Save puts a recipe the actor may read, but did not write, into their
// collection. Saving it again changes nothing and is no error, also at the
// limit. A recipe the actor may not read gives ErrNotFound, their own
// recipe ErrSaveOwn, and a new save beyond MaxSavesPerUser readable saves
// ErrTooManySaves.
func (s *Service) Save(ctx context.Context, actor, id uuid.UUID) error {
	return s.repo.InTx(ctx, func(tx Repository) error {
		author, err := tx.ReadableAuthorOf(ctx, actor, id)
		if errors.Is(err, ErrNotFound) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("author of recipe: %w", err)
		}
		if author == actor {
			return ErrSaveOwn
		}
		added, err := tx.AddSave(ctx, actor, id)
		if errors.Is(err, ErrNotFound) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("save recipe: %w", err)
		}
		if !added {
			return nil
		}
		// Counted after the insert, in the same transaction, so the new
		// save is in it; an error rolls the insert back. Each transaction
		// sees only its own save and the committed ones, so k saves at the
		// same moment can exceed the limit by up to k-1, like
		// MaxRecipesPerUser.
		n, err := tx.CountReadableSaves(ctx, actor)
		if err != nil {
			return fmt.Errorf("count saves: %w", err)
		}
		if n > MaxSavesPerUser {
			return ErrTooManySaves
		}
		return nil
	})
}

// Unsave removes a recipe from the actor's saves. It never answers
// ErrNotFound: removing a save that does not exist, or of a recipe the
// actor can no longer read, is fine (the contract answers 204).
func (s *Service) Unsave(ctx context.Context, actor, id uuid.UUID) error {
	if err := s.repo.RemoveSave(ctx, actor, id); err != nil {
		return fmt.Errorf("unsave recipe: %w", err)
	}
	return nil
}

// Replace overwrites the content of the actor's recipe as a whole. baseSeq
// is the ServerSeq the actor's edit started from; if the recipe was saved
// since, nothing changes and the error is ErrOutdated. Order of the checks:
// readable (else ErrNotFound), author (else ErrForbidden), then the
// content, so a stranger learns nothing from the validation.
func (s *Service) Replace(ctx context.Context, actor, id uuid.UUID, baseSeq int64, in Content) (Recipe, error) {
	if err := requireAuthor(ctx, s.repo, actor, id); err != nil {
		return Recipe{}, err
	}
	content, err := normalizeContent(in)
	if err != nil {
		return Recipe{}, err
	}
	err = s.repo.InTx(ctx, func(tx Repository) error {
		ok, err := tx.UpdateIfCurrent(ctx, id, actor, baseSeq, content)
		if err != nil {
			return fmt.Errorf("update recipe: %w", err)
		}
		if !ok {
			return s.whyNotUpdated(ctx, tx, id)
		}
		if err := tx.ReplaceIngredients(ctx, id, content.Ingredients); err != nil {
			return fmt.Errorf("replace ingredients: %w", err)
		}
		return nil
	})
	if err != nil {
		return Recipe{}, err
	}
	// As in Create: if another device deletes the recipe right after the
	// commit, this read answers ErrNotFound although the replace succeeded.
	rec, err := s.repo.GetReadable(ctx, actor, id)
	if err != nil {
		return Recipe{}, fmt.Errorf("read replaced recipe: %w", err)
	}
	return rec, nil
}

// whyNotUpdated tells why UpdateIfCurrent changed no row. requireAuthor
// already checked the author, so the recipe was either deleted after that
// check (ErrNotFound) or saved by someone else since baseSeq (ErrOutdated).
// It asks in the same transaction, so a client whose recipe was deleted
// gets 404 and not the conflict dialog.
func (s *Service) whyNotUpdated(ctx context.Context, tx Repository, id uuid.UUID) error {
	_, err := tx.AuthorOf(ctx, id)
	if errors.Is(err, ErrNotFound) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("author of recipe: %w", err)
	}
	return ErrOutdated
}

// Delete removes the actor's recipe with its ingredients and saves. Copies
// of it stay and lose their link to it.
func (s *Service) Delete(ctx context.Context, actor, id uuid.UUID) error {
	if err := requireAuthor(ctx, s.repo, actor, id); err != nil {
		return err
	}
	ok, err := s.repo.Delete(ctx, id, actor)
	if err != nil {
		return fmt.Errorf("delete recipe: %w", err)
	}
	if !ok {
		// Deleted by a request at the same moment.
		return ErrNotFound
	}
	return nil
}

// requireAuthor returns ErrNotFound if the actor may not read the recipe and
// ErrForbidden if they may read it but did not write it. It reads only the
// author, still through the read rule, so 404 comes before 403. The
// interface names the one method it needs, so both services can use it with
// their repository.
func requireAuthor(ctx context.Context, repo interface {
	ReadableAuthorOf(ctx context.Context, viewer, id uuid.UUID) (uuid.UUID, error)
}, actor, id uuid.UUID) error {
	author, err := repo.ReadableAuthorOf(ctx, actor, id)
	if errors.Is(err, ErrNotFound) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("author of recipe: %w", err)
	}
	if author != actor {
		return ErrForbidden
	}
	return nil
}
