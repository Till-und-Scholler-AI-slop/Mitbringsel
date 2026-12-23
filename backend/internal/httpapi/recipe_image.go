package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/recipe"
)

const (
	recipeImagePath     = recipePath + "/image"
	recipeImageCropPath = recipeImagePath + "/crop"
	recipeImageFilePath = recipePath + "/images/{imageId}/{size}"

	// maxImageUploadBytes is the whole body: two files and room for the
	// JSON and the multipart headers.
	maxImageUploadBytes = 2*recipe.MaxImageBytes + 64<<10

	// imageUploadTimeout is how long the body may take. The server has no
	// ReadTimeout (see cmd/server), so without this a client could keep an
	// upload open for ever.
	imageUploadTimeout = 60 * time.Second
)

// RecipeImageService is everything the handlers need from the images of
// recipes. *recipe.ImageService satisfies it; tests use a fake.
type RecipeImageService interface {
	Put(ctx context.Context, actor, recipeID uuid.UUID, in recipe.NewImage) (recipe.ImageState, error)
	SetCrop(ctx context.Context, actor, recipeID, imageID uuid.UUID, baseSeq int64, crop recipe.Crop) (recipe.ImageState, error)
	Remove(ctx context.Context, actor, recipeID uuid.UUID, baseSeq int64) (recipe.ImageState, error)
	Open(ctx context.Context, actor, recipeID, imageID uuid.UUID, size recipe.ImageSize) (recipe.ImageContent, error)
}

// imageCrop is the part of an image to show. As in replaceRecipeRequest, the
// pointers tell "left out" from 0. The structs below embed it, and
// encoding/json treats its fields as theirs.
type imageCrop struct {
	FocusX *float64 `json:"focusX"`
	FocusY *float64 `json:"focusY"`
	Zoom   *float64 `json:"zoom"`
}

func (c imageCrop) complete() bool {
	return c.FocusX != nil && c.FocusY != nil && c.Zoom != nil
}

func (c imageCrop) crop() recipe.Crop {
	return recipe.Crop{FocusX: *c.FocusX, FocusY: *c.FocusY, Zoom: *c.Zoom}
}

// imageChange are the fields an upload and a new crop have in common.
type imageChange struct {
	BaseSeq *int64 `json:"baseSeq"`
	imageCrop
}

func (c imageChange) complete() bool {
	return c.BaseSeq != nil && c.imageCrop.complete()
}

// imageMeta is the part meta of an upload (RecipeImageMeta).
type imageMeta struct {
	ID uuid.UUID `json:"id"`
	imageChange
}

// setImageCropRequest is the body of PUT /recipes/{recipeId}/image/crop.
type setImageCropRequest struct {
	ImageID uuid.UUID `json:"imageId"`
	imageChange
}

// errBadUpload means the body is not the multipart form of the contract.
var errBadUpload = errors.New("malformed image upload")

// putRecipeImageHandler takes an upload. timeout is a parameter so that
// tests do not have to wait for the real one.
func putRecipeImageHandler(images RecipeImageService, timeout time.Duration) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, id, ok := actorAndRecipeFrom(w, r)
		if !ok {
			return
		}
		in, err := readImageUpload(w, r, timeout)
		if err != nil {
			writeUploadError(w, err)
			return
		}

		state, err := images.Put(r.Context(), actor, id, in)
		if errors.Is(err, context.Canceled) {
			// The client gave up, for example while its image waited to be
			// checked. Nobody is left to answer, and nothing is broken.
			slog.Info("recipes: put recipe image: the client is gone")
			return
		}
		if err != nil {
			writeRecipeError(w, "put recipe image", err)
			return
		}
		writeJSON(w, http.StatusOK, newRecipeImageState(state))
	}
}

// readImageUpload reads the whole body into memory, which its limit keeps
// small. Not with r.ParseMultipartForm: that writes large parts to /tmp, and
// the container has none.
func readImageUpload(w http.ResponseWriter, r *http.Request, timeout time.Duration) (recipe.NewImage, error) {
	// A ResponseController reaches the connection behind w. The deadline
	// makes a read that waits longer fail. It is for this body only: the
	// server drops it when the body was read to its end.
	if err := http.NewResponseController(w).SetReadDeadline(time.Now().Add(timeout)); err != nil {
		return recipe.NewImage{}, err
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxImageUploadBytes)
	return readImageParts(r)
}

// readImageParts reads the three parts in the order of the contract.
func readImageParts(r *http.Request) (recipe.NewImage, error) {
	parts, err := r.MultipartReader()
	if err != nil {
		return recipe.NewImage{}, errors.Join(errBadUpload, err)
	}
	metaJSON, err := readPart(parts, "meta")
	if err != nil {
		return recipe.NewImage{}, err
	}
	large, err := readPart(parts, "large")
	if err != nil {
		return recipe.NewImage{}, err
	}
	preview, err := readPart(parts, "preview")
	if err != nil {
		return recipe.NewImage{}, err
	}
	// io.EOF is the only right answer: anything else is a fourth part or a
	// body that was cut off.
	if _, err := parts.NextPart(); err != io.EOF {
		return recipe.NewImage{}, errors.Join(errBadUpload, err)
	}

	var meta imageMeta
	if err := json.Unmarshal(metaJSON, &meta); err != nil {
		return recipe.NewImage{}, errors.Join(errBadUpload, err)
	}
	// The nil UUID also stands for a missing id.
	if meta.ID == uuid.Nil || !meta.complete() {
		return recipe.NewImage{}, errBadUpload
	}
	return recipe.NewImage{
		ID:      meta.ID,
		BaseSeq: *meta.BaseSeq,
		Crop:    meta.crop(),
		Large:   large,
		Preview: preview,
	}, nil
}

// readPart reads the next part, which must have this name. The size of each
// file is checked by the service; here only the whole body has a limit.
func readPart(parts *multipart.Reader, name string) ([]byte, error) {
	part, err := parts.NextPart()
	if err != nil {
		return nil, errors.Join(errBadUpload, err)
	}
	if part.FormName() != name {
		return nil, errBadUpload
	}
	data, err := io.ReadAll(part)
	if err != nil {
		return nil, errors.Join(errBadUpload, err)
	}
	return data, nil
}

// writeUploadError answers a body that could not be read. A slow network is
// not a malformed request: 408 tells the client that trying again can work.
func writeUploadError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, os.ErrDeadlineExceeded):
		writeError(w, http.StatusRequestTimeout, apigen.ErrorCodeRequestTimeout)
	case errors.Is(err, errBadUpload):
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
	default:
		slog.Error("recipes: read image upload", "error", err)
		writeError(w, http.StatusInternalServerError, apigen.ErrorCodeInternal)
	}
}

func setRecipeImageCropHandler(images RecipeImageService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, id, ok := actorAndRecipeFrom(w, r)
		if !ok {
			return
		}
		var req setImageCropRequest
		if !decodeBody(w, r, &req) {
			return
		}
		if req.ImageID == uuid.Nil || !req.complete() {
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return
		}

		state, err := images.SetCrop(r.Context(), actor, id, req.ImageID, *req.BaseSeq, req.crop())
		if err != nil {
			writeRecipeError(w, "set recipe image crop", err)
			return
		}
		writeJSON(w, http.StatusOK, newRecipeImageState(state))
	}
}

func deleteRecipeImageHandler(images RecipeImageService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, id, ok := actorAndRecipeFrom(w, r)
		if !ok {
			return
		}
		values := r.URL.Query()["baseSeq"]
		if len(values) != 1 {
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return
		}
		baseSeq, err := strconv.ParseInt(values[0], 10, 64)
		if err != nil {
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return
		}

		state, err := images.Remove(r.Context(), actor, id, baseSeq)
		if err != nil {
			writeRecipeError(w, "remove recipe image", err)
			return
		}
		writeJSON(w, http.StatusOK, newRecipeImageState(state))
	}
}

// getRecipeImageHandler sends one file. "no-cache" lets the browser keep it
// but makes it ask again after each load of the page, so whoever lost the
// right to read the recipe sees its image until then at most: within an open
// page the browser may show it again without asking (ADR 0018). If it has
// the file already, the answer is 304 without it.
func getRecipeImageHandler(images RecipeImageService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, id, ok := actorAndRecipeFrom(w, r)
		if !ok {
			return
		}
		imageID, ok := pathUUID(w, r, "imageId")
		if !ok {
			return
		}
		size := apigen.RecipeImageSize(r.PathValue("size"))
		if !size.Valid() {
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return
		}

		content, err := images.Open(r.Context(), actor, id, imageID, recipe.ImageSize(size))
		if err != nil {
			writeRecipeError(w, "get recipe image", err)
			return
		}
		defer func() { _ = content.Close() }() // only read, nothing to lose

		h := w.Header()
		h.Set("Content-Type", "image/jpeg")
		// Never let the browser guess that it is something else.
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Cache-Control", "private, no-cache")
		h.Set("ETag", `"`+content.Version+`"`)
		// ServeContent compares the ETag with If-None-Match and answers 304
		// or streams the file. Without a time it sends no Last-Modified.
		http.ServeContent(w, r, "", time.Time{}, content)
	}
}

// newRecipeImageState translates the state into the RecipeImageState schema.
func newRecipeImageState(s recipe.ImageState) apigen.RecipeImageState {
	return apigen.RecipeImageState{Image: newRecipeImageResponse(s.Image), ImageSeq: s.Seq}
}
