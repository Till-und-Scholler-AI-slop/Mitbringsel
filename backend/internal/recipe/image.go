package recipe

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"time"

	"github.com/google/uuid"
)

// Limits of the crop; migration 00017 checks the same ones.
const (
	MinImageZoom = 1
	MaxImageZoom = 4
)

const (
	// orphanAge is how old a file has to be before DeleteOrphans touches
	// it. An upload writes its files before its row, so a young file
	// without a row can belong to an upload that is still running.
	orphanAge = time.Hour

	// maxParallelChecks is how many images are decoded at the same time.
	// Decoding needs up to 62 MB for the worst file that is allowed (1600 x
	// 1600 px, progressive, four colours), and 4 to 8 MB for what the app
	// sends. It takes about 30 ms, and about a third of a second for the
	// worst file, so one after the other is fast enough, and a burst of
	// uploads cannot fill the memory of the server.
	maxParallelChecks = 1
)

// Errors of the images. Each one stands for one error code of the API
// (mapped in httpapi).
var (
	// ErrImageInvalid means a file or the crop breaks a rule of the
	// contract (putRecipeImage); the wrapped text says which one.
	ErrImageInvalid = errors.New("invalid recipe image")
	// ErrImageOutdated means the image changed since the version the actor
	// started from; nothing was changed.
	ErrImageOutdated = errors.New("recipe image changed in the meantime")
	// ErrImageNotFound means there is no such image to read: the recipe is
	// gone or not readable, the image was replaced or removed, or its file
	// is missing. They all look the same on purpose.
	ErrImageNotFound = errors.New("recipe image not found")
	// ErrImageNoSpace means the disk is nearly full, so no new image is
	// stored for now. Everything else about images still works.
	ErrImageNoSpace = errors.New("no space for recipe images")
)

// Crop is the part of an image to show, see Image.
type Crop struct {
	FocusX float64
	FocusY float64
	Zoom   float64
}

// valid is written so that NaN, which is never >= anything, is invalid.
func (c Crop) valid() bool {
	return c.FocusX >= 0 && c.FocusX <= 1 &&
		c.FocusY >= 0 && c.FocusY <= 1 &&
		c.Zoom >= MinImageZoom && c.Zoom <= MaxImageZoom
}

// ImageState is what is stored about the image of a recipe. Image is nil if
// it has none, Seq is Recipe.ImageSeq.
type ImageState struct {
	Image *Image
	Seq   int64
}

// NewImage is an upload.
type NewImage struct {
	// ID is picked by the client, so a repeated upload is recognised.
	ID uuid.UUID
	// BaseSeq is the Recipe.ImageSeq the change started from.
	BaseSeq int64
	Crop    Crop
	// Large and Preview are the two JPEG files.
	Large   []byte
	Preview []byte
}

// ImageContent is one file of an image, open for reading.
type ImageContent struct {
	// ReadSeekCloser is embedded: ImageContent has its methods. The caller
	// has to call Close.
	io.ReadSeekCloser
	// Version is different for every file ever stored.
	Version string
}

// ImageRepository stores which image a recipe has. A change with a baseSeq
// happens in one statement and only if the image still has this number, so
// of two changes from the same base exactly one wins.
type ImageRepository interface {
	// ReadableAuthorOf is the one of Repository.
	ReadableAuthorOf(ctx context.Context, viewer, id uuid.UUID) (uuid.UUID, error)
	// ImageState returns the image of the recipe, without the read rule, or
	// ErrNotFound if the recipe does not exist.
	ImageState(ctx context.Context, recipeID uuid.UUID) (ImageState, error)
	// PutImage sets or replaces the image. A recipe that never had one has
	// the number 0. false means the number is another one, ErrNotFound that
	// the recipe does not exist (any more).
	PutImage(ctx context.Context, recipeID uuid.UUID, baseSeq int64, fileID uuid.UUID, img Image) (bool, error)
	// SetImageCrop changes the crop. false means the recipe has another
	// image, another number or is gone.
	SetImageCrop(ctx context.Context, recipeID, imageID uuid.UUID, baseSeq int64, crop Crop) (bool, error)
	// RemoveImage removes the image. false means the recipe has none,
	// another number or is gone.
	RemoveImage(ctx context.Context, recipeID uuid.UUID, baseSeq int64) (bool, error)
	// ReadableImageFile returns the file ID of the image, or
	// ErrImageNotFound if the recipe does not have this image or viewer may
	// not read the recipe.
	ReadableImageFile(ctx context.Context, viewer, recipeID, imageID uuid.UUID) (uuid.UUID, error)
	// ImageFileIDs returns the file IDs of all images. hasUsers is false if
	// the database has no user at all.
	ImageFileIDs(ctx context.Context) (ids map[uuid.UUID]bool, hasUsers bool, err error)
}

// ImageService holds the rules for the images of recipes (ADR 0018). Like
// Service, every method checks what the actor may do.
type ImageService struct {
	repo  ImageRepository
	files *ImageDir
	space *spaceGuard
	// checks limits how many images are decoded at once. A channel with a
	// buffer works as a counter: sending takes a place and waits while all
	// are taken, receiving gives it back.
	checks chan struct{}
}

// NewImageService returns a service that keeps the files in the given
// folder. It refuses new images while fewer than minFreeBytes are free on
// the disk of the folder; 0 means it never does.
func NewImageService(repo ImageRepository, files *ImageDir, minFreeBytes uint64) *ImageService {
	return &ImageService{
		repo:   repo,
		files:  files,
		space:  &spaceGuard{minFree: minFreeBytes, free: files.freeBytes},
		checks: make(chan struct{}, maxParallelChecks),
	}
}

// Put sets or replaces the image of the actor's recipe. If the image already
// has this ID, it is a repeated upload: nothing changes, not even the crop,
// and the answer is the current state. If the image changed since
// in.BaseSeq, the error is ErrImageOutdated. If the disk is nearly full, it
// is ErrImageNoSpace.
func (s *ImageService) Put(ctx context.Context, actor, recipeID uuid.UUID, in NewImage) (ImageState, error) {
	if err := requireAuthor(ctx, s.repo, actor, recipeID); err != nil {
		return ImageState{}, err
	}
	// PutImage decides whether BaseSeq is right. Looking here as well saves
	// decoding and writing two files that nobody will ever see.
	current, err := s.repo.ImageState(ctx, recipeID)
	if err != nil {
		return ImageState{}, fmt.Errorf("image of recipe: %w", err)
	}
	isThis := func(img *Image) bool { return img != nil && img.ID == in.ID }
	if isThis(current.Image) {
		return current, nil
	}
	if current.Seq != in.BaseSeq {
		return ImageState{}, ErrImageOutdated
	}

	if !in.Crop.valid() {
		return ImageState{}, fmt.Errorf("%w: crop %+v", ErrImageInvalid, in.Crop)
	}
	// Before the check of the files, which costs much more. A repeated
	// upload never gets here: it needs no space and is a success as always.
	if !s.space.hasRoom() {
		return ImageState{}, ErrImageNoSpace
	}
	width, height, err := s.check(ctx, in)
	if err != nil {
		return ImageState{}, err
	}

	// First the files, then the row: the other way round the database would
	// point to files that do not exist yet. If anything fails from here on,
	// the files have no row, and DeleteOrphans finds them.
	fileID, err := uuid.NewRandom()
	if err != nil {
		return ImageState{}, fmt.Errorf("new file ID: %w", err)
	}
	if err := s.files.Write(fileID, in.Large, in.Preview); err != nil {
		return ImageState{}, fmt.Errorf("write image files: %w", err)
	}
	changed, err := s.repo.PutImage(ctx, recipeID, in.BaseSeq, fileID, Image{
		ID: in.ID, Width: width, Height: height,
		FocusX: in.Crop.FocusX, FocusY: in.Crop.FocusY, Zoom: in.Crop.Zoom,
	})
	if err != nil {
		return ImageState{}, fmt.Errorf("store image: %w", err)
	}
	return s.stateAfter(ctx, recipeID, changed, isThis)
}

// CopiedFiles are the file IDs of an image and of its copy.
type CopiedFiles struct {
	Original, Copy uuid.UUID
}

// CopyFiles copies the two files of an image the actor may read, under a new
// file ID. No image uses them yet: the caller stores the row
// (InsertImageCopy), and if it does not, DeleteOrphans finds the files. The
// error is ErrImageNotFound if the actor cannot have the image, for any
// reason, and ErrImageNoSpace if the disk is nearly full. The files are not
// checked again: Put did when they were uploaded.
func (s *ImageService) CopyFiles(ctx context.Context, actor, recipeID, imageID uuid.UUID) (CopiedFiles, error) {
	original, err := s.repo.ReadableImageFile(ctx, actor, recipeID, imageID)
	if err != nil {
		return CopiedFiles{}, fmt.Errorf("file of image: %w", err)
	}
	if !s.space.hasRoom() {
		return CopiedFiles{}, ErrImageNoSpace
	}
	large, errLarge := s.files.read(original, ImageLarge)
	preview, errPreview := s.files.read(original, ImagePreview)
	// errors.Join is nil if both are, and errors.Is looks into both.
	if err := errors.Join(errLarge, errPreview); errors.Is(err, fs.ErrNotExist) {
		// After a restore, as in Open.
		slog.Warn("recipe image has no file to copy", "recipe", recipeID)
		return CopiedFiles{}, ErrImageNotFound
	} else if err != nil {
		return CopiedFiles{}, fmt.Errorf("read image files: %w", err)
	}
	fileID, err := uuid.NewRandom()
	if err != nil {
		return CopiedFiles{}, fmt.Errorf("new file ID: %w", err)
	}
	if err := s.files.Write(fileID, large, preview); err != nil {
		return CopiedFiles{}, fmt.Errorf("write image files: %w", err)
	}
	return CopiedFiles{Original: original, Copy: fileID}, nil
}

// check runs checkImage as soon as a place is free.
func (s *ImageService) check(ctx context.Context, in NewImage) (width, height int, err error) {
	select {
	case s.checks <- struct{}{}:
		defer func() { <-s.checks }()
	case <-ctx.Done(): // the client is gone
		return 0, 0, ctx.Err()
	}
	return checkImage(in.Large, in.Preview)
}

// SetCrop changes which part of the image the recipe of the actor shows. If
// the image has this crop already, nothing changes and that is no error. If
// it changed since baseSeq, or is another one, the error is
// ErrImageOutdated.
func (s *ImageService) SetCrop(ctx context.Context, actor, recipeID, imageID uuid.UUID, baseSeq int64, crop Crop) (ImageState, error) {
	if err := requireAuthor(ctx, s.repo, actor, recipeID); err != nil {
		return ImageState{}, err
	}
	if !crop.valid() {
		return ImageState{}, fmt.Errorf("%w: crop %+v", ErrImageInvalid, crop)
	}
	hasCrop := func(img *Image) bool {
		return img != nil && img.ID == imageID && Crop{img.FocusX, img.FocusY, img.Zoom} == crop
	}
	current, err := s.repo.ImageState(ctx, recipeID)
	if err != nil {
		return ImageState{}, fmt.Errorf("image of recipe: %w", err)
	}
	if hasCrop(current.Image) {
		return current, nil
	}
	changed, err := s.repo.SetImageCrop(ctx, recipeID, imageID, baseSeq, crop)
	if err != nil {
		return ImageState{}, fmt.Errorf("set crop: %w", err)
	}
	return s.stateAfter(ctx, recipeID, changed, hasCrop)
}

// Remove removes the image of the actor's recipe. Without an image nothing
// changes and that is no error. If the image changed since baseSeq, the
// error is ErrImageOutdated. From now on nobody can read the image; its
// files go with the next DeleteOrphans.
func (s *ImageService) Remove(ctx context.Context, actor, recipeID uuid.UUID, baseSeq int64) (ImageState, error) {
	if err := requireAuthor(ctx, s.repo, actor, recipeID); err != nil {
		return ImageState{}, err
	}
	changed, err := s.repo.RemoveImage(ctx, recipeID, baseSeq)
	if err != nil {
		return ImageState{}, fmt.Errorf("remove image: %w", err)
	}
	return s.stateAfter(ctx, recipeID, changed, func(img *Image) bool { return img == nil })
}

// stateAfter reads the state after a write. If the write changed nothing,
// it can still be fine: an earlier try, or one at the same moment, already
// did what the actor asks for. as reports whether the image is as asked.
//
// As in Service.Replace, a change from another device can come between the
// write and this read. The answer is then the newer state, which is what the
// contract promises.
func (s *ImageService) stateAfter(ctx context.Context, recipeID uuid.UUID, changed bool, as func(*Image) bool) (ImageState, error) {
	state, err := s.repo.ImageState(ctx, recipeID)
	if err != nil {
		return ImageState{}, fmt.Errorf("image of recipe: %w", err)
	}
	if !changed && !as(state.Image) {
		return ImageState{}, ErrImageOutdated
	}
	return state, nil
}

// Open opens a file of the image for a reader of the recipe. The caller
// closes it. Whatever the reason, the only error for "you cannot have this"
// is ErrImageNotFound.
func (s *ImageService) Open(ctx context.Context, actor, recipeID, imageID uuid.UUID, size ImageSize) (ImageContent, error) {
	fileID, err := s.repo.ReadableImageFile(ctx, actor, recipeID, imageID)
	if err != nil {
		return ImageContent{}, fmt.Errorf("file of image: %w", err)
	}
	f, err := s.files.Open(fileID, size)
	if errors.Is(err, fs.ErrNotExist) {
		// Can happen after a restore (ADR 0018).
		slog.Warn("recipe image has no file", "recipe", recipeID, "size", size)
		return ImageContent{}, ErrImageNotFound
	}
	if err != nil {
		return ImageContent{}, fmt.Errorf("open image: %w", err)
	}
	// The file ID never leaves the server, so the version is a hash of it.
	sum := sha256.Sum256([]byte(imageFileName(fileID, size)))
	return ImageContent{ReadSeekCloser: f, Version: hex.EncodeToString(sum[:16])}, nil
}

// DeleteOrphans deletes the files that belong to no image and are older than
// orphanAge, and returns how many. This one rule covers every way a file can
// be left over: image replaced or removed, recipe or account deleted, upload
// aborted, database restored.
//
// It deletes nothing if the answer of the database is in doubt: after any
// error, and if there is not a single user. Then this is most likely a new
// database next to the images of an old one, in the middle of a restore.
func (s *ImageService) DeleteOrphans(ctx context.Context) (int64, error) {
	old, err := s.files.olderThan(time.Now().Add(-orphanAge))
	if err != nil {
		return 0, fmt.Errorf("list image files: %w", err)
	}
	if len(old) == 0 {
		return 0, nil
	}
	used, hasUsers, err := s.repo.ImageFileIDs(ctx)
	if err != nil {
		return 0, fmt.Errorf("list images: %w", err)
	}
	if !hasUsers {
		return 0, fmt.Errorf("found %d image files, but the database has no users: nothing deleted", len(old))
	}
	var deleted int64
	for _, f := range old {
		if used[f.id] {
			continue
		}
		ok, err := s.files.remove(f)
		if err != nil {
			return deleted, fmt.Errorf("delete image file: %w", err)
		}
		if ok {
			deleted++
		}
	}
	return deleted, nil
}
