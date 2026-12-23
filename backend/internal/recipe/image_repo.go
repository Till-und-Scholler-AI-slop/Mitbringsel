package recipe

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"tuolino/internal/platform/db/sqlcgen"
)

// imagesRecipeFK is the constraint that ties recipe_images.recipe_id to
// recipes.
const imagesRecipeFK = "recipe_images_recipe_id_fkey"

var _ ImageRepository = (*PostgresRepository)(nil)

func (r *PostgresRepository) ImageState(ctx context.Context, recipeID uuid.UUID) (ImageState, error) {
	row, err := r.q.GetRecipeImage(ctx, recipeID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ImageState{}, ErrNotFound
	}
	if err != nil {
		return ImageState{}, err
	}
	return ImageState{
		Image: toImage(row.ImageID, row.Width, row.Height, row.FocusX, row.FocusY, row.Zoom),
		Seq:   row.Seq,
	}, nil
}

func (r *PostgresRepository) PutImage(ctx context.Context, recipeID uuid.UUID, baseSeq int64, fileID uuid.UUID, img Image) (bool, error) {
	n, err := r.q.PutRecipeImage(ctx, sqlcgen.PutRecipeImageParams{
		RecipeID: recipeID,
		ImageID:  img.ID,
		FileID:   fileID,
		Width:    int32(img.Width),
		Height:   int32(img.Height),
		FocusX:   img.FocusX,
		FocusY:   img.FocusY,
		Zoom:     img.Zoom,
		BaseSeq:  baseSeq,
	})
	// The recipe was deleted after the service checked it.
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == foreignKeyViolation && pgErr.ConstraintName == imagesRecipeFK {
		return false, ErrNotFound
	}
	return n > 0, err
}

func (r *PostgresRepository) InsertImageCopy(ctx context.Context, id, author, original uuid.UUID, img CopyImage, files CopiedFiles) (bool, error) {
	n, err := r.q.CopyRecipeImage(ctx, sqlcgen.CopyRecipeImageParams{
		RecipeID:       id,
		ImageID:        img.ID,
		FileID:         files.Copy,
		FocusX:         img.Crop.FocusX,
		FocusY:         img.Crop.FocusY,
		Zoom:           img.Crop.Zoom,
		OriginalID:     original,
		OriginalFileID: files.Original,
		Viewer:         author,
	})
	return n > 0, err
}

func (r *PostgresRepository) SetImageCrop(ctx context.Context, recipeID, imageID uuid.UUID, baseSeq int64, crop Crop) (bool, error) {
	n, err := r.q.SetRecipeImageCrop(ctx, sqlcgen.SetRecipeImageCropParams{
		RecipeID: recipeID,
		ImageID:  imageID,
		BaseSeq:  baseSeq,
		FocusX:   crop.FocusX,
		FocusY:   crop.FocusY,
		Zoom:     crop.Zoom,
	})
	return n > 0, err
}

func (r *PostgresRepository) RemoveImage(ctx context.Context, recipeID uuid.UUID, baseSeq int64) (bool, error) {
	n, err := r.q.RemoveRecipeImage(ctx, sqlcgen.RemoveRecipeImageParams{RecipeID: recipeID, BaseSeq: baseSeq})
	return n > 0, err
}

func (r *PostgresRepository) ReadableImageFile(ctx context.Context, viewer, recipeID, imageID uuid.UUID) (uuid.UUID, error) {
	id, err := r.q.GetReadableRecipeImageFile(ctx, sqlcgen.GetReadableRecipeImageFileParams{
		Viewer:   viewer,
		RecipeID: recipeID,
		ImageID:  imageID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, ErrImageNotFound
	}
	return id, err
}

func (r *PostgresRepository) ImageFileIDs(ctx context.Context) (ids map[uuid.UUID]bool, hasUsers bool, err error) {
	if hasUsers, err = r.q.HasUsers(ctx); err != nil {
		return nil, false, err
	}
	list, err := r.q.ListRecipeImageFiles(ctx)
	if err != nil {
		return nil, false, err
	}
	ids = make(map[uuid.UUID]bool, len(list))
	for _, id := range list {
		ids[id] = true
	}
	return ids, hasUsers, nil
}
