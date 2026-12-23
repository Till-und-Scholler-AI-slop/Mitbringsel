package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/recipe"
)

const (
	recipesPath    = "/api/v1/recipes"
	recipePath     = recipesPath + "/{recipeId}"
	recipeSavePath = recipePath + "/save"
	// myRecipesPath is the collection of the logged-in user.
	myRecipesPath = mePath + "/recipes"

	// maxRecipeBodyBytes is far above a real recipe: 50 steps of 2000
	// characters and 100 full ingredients are about 150 KiB in plain
	// Latin text. Only a recipe at every limit written in 4-byte characters
	// goes over it and gets INVALID_REQUEST instead of a field error.
	maxRecipeBodyBytes = 512 << 10 // 512 KiB
)

// RecipeService is everything the handlers need from recipes.
// *recipe.Service satisfies it; tests use a fake.
type RecipeService interface {
	Create(ctx context.Context, actor uuid.UUID, in recipe.NewRecipe) (rec recipe.Recipe, created bool, err error)
	Get(ctx context.Context, actor, id uuid.UUID) (recipe.Recipe, error)
	GetMany(ctx context.Context, actor uuid.UUID, ids []uuid.UUID) ([]recipe.Recipe, error)
	Collection(ctx context.Context, actor uuid.UUID) ([]recipe.Summary, error)
	Replace(ctx context.Context, actor, id uuid.UUID, baseSeq int64, in recipe.Content) (recipe.Recipe, error)
	Delete(ctx context.Context, actor, id uuid.UUID) error
	Save(ctx context.Context, actor, id uuid.UUID) error
	Unsave(ctx context.Context, actor, id uuid.UUID) error
}

// createRecipeRequest is the body of POST /recipes. Unlike the generated
// apigen.CreateRecipeRequest, Recipe is a pointer: a missing or null recipe
// is INVALID_REQUEST and not the first field error of an empty recipe.
type createRecipeRequest struct {
	ID           *uuid.UUID            `json:"id"`
	CopiedFromID *uuid.UUID            `json:"copiedFromId"`
	CopyImage    *copyImageRequest     `json:"copyImage"`
	Recipe       *apigen.RecipeContent `json:"recipe"`
}

// copyImageRequest is CopyRecipeImage; the pointers tell "left out" from 0,
// as in imageChange.
type copyImageRequest struct {
	ID         uuid.UUID `json:"id"`
	OriginalID uuid.UUID `json:"originalId"`
	imageCrop
}

func (r copyImageRequest) complete() bool {
	return r.ID != uuid.Nil && r.OriginalID != uuid.Nil && r.imageCrop.complete()
}

// replaceRecipeRequest is the body of PUT /recipes/{recipeId}. The generated
// apigen.ReplaceRecipeRequest has BaseSeq as a plain int64, so a missing
// baseSeq would read as 0 and end as RECIPE_OUTDATED; the pointers tell
// "left out" apart and answer INVALID_REQUEST instead.
type replaceRecipeRequest struct {
	BaseSeq *int64                `json:"baseSeq"`
	Recipe  *apigen.RecipeContent `json:"recipe"`
}

// createRecipeHandler creates a recipe. limitImages is the limit of the image
// uploads: a copy that takes an image along writes the same files as an
// upload, so it counts there too. Only the body tells, so the limit runs in
// here and not in front of the handler.
func createRecipeHandler(recipes RecipeService, limitImages func(http.HandlerFunc) http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, ok := actorFrom(w, r)
		if !ok {
			return
		}
		var req createRecipeRequest
		if !decodeBodyMax(w, r, &req, maxRecipeBodyBytes) {
			return
		}
		// The service reads uuid.Nil as "pick an ID". A client that sends
		// the nil UUID itself would get a new recipe on every repeat, so
		// repeating would no longer be harmless; refuse it instead.
		if req.Recipe == nil || (req.ID != nil && *req.ID == uuid.Nil) {
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return
		}
		if req.CopyImage != nil && !req.CopyImage.complete() {
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return
		}

		in := recipe.NewRecipe{Content: newRecipeContent(*req.Recipe)}
		if req.ID != nil {
			in.ID = *req.ID
		}
		// A copy: the service stores the link only if the actor may read the
		// original and did not write it, and creates the recipe without it
		// otherwise (contract). So an unknown or nil copiedFromId is no
		// error either; the zero UUID already means "no copy".
		if req.CopiedFromID != nil {
			in.CopiedFromID = *req.CopiedFromID
		}

		create := func(w http.ResponseWriter, r *http.Request) {
			rec, created, err := recipes.Create(r.Context(), actor, in)
			if err != nil {
				writeRecipeError(w, "create recipe", err)
				return
			}
			// A repeated create returns the stored recipe with 200, so the
			// client can tell it from a new one.
			status := http.StatusOK
			if created {
				status = http.StatusCreated
			}
			writeJSON(w, status, newRecipeResponse(rec))
		}
		if img := req.CopyImage; img != nil {
			in.CopyImage = &recipe.CopyImage{ID: img.ID, OriginalID: img.OriginalID, Crop: img.crop()}
			create = limitImages(create)
		}
		create(w, r)
	}
}

func getRecipeHandler(recipes RecipeService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, id, ok := actorAndRecipeFrom(w, r)
		if !ok {
			return
		}

		rec, err := recipes.Get(r.Context(), actor, id)
		if err != nil {
			writeRecipeError(w, "get recipe", err)
			return
		}
		writeJSON(w, http.StatusOK, newRecipeResponse(rec))
	}
}

// getRecipesHandler answers GET /recipes?ids=a,b,c with the readable
// recipes among the IDs. The service checks the number of IDs after
// removing duplicates (1 to recipe.MaxRecipesPerFetch); the handler only
// reads them.
func getRecipesHandler(recipes RecipeService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, ok := actorFrom(w, r)
		if !ok {
			return
		}
		ids, ok := recipeIDsFrom(w, r)
		if !ok {
			return
		}

		found, err := recipes.GetMany(r.Context(), actor, ids)
		if err != nil {
			writeRecipeError(w, "get recipes", err)
			return
		}
		// make instead of a nil slice, so "none readable" is [] and not
		// null.
		resp := apigen.RecipeList{Recipes: make([]apigen.Recipe, len(found))}
		for i, rec := range found {
			resp.Recipes[i] = newRecipeResponse(rec)
		}
		writeJSON(w, http.StatusOK, resp)
	}
}

// recipeIDsFrom reads the query parameter ids, one comma-separated list
// (style form, explode false in the contract). A missing or repeated
// parameter, an empty entry or an invalid UUID is INVALID_REQUEST; on
// failure it has answered already and returns false.
func recipeIDsFrom(w http.ResponseWriter, r *http.Request) ([]uuid.UUID, bool) {
	// r.URL.Query() maps each name to all its values, so a repeated ids
	// shows up as more than one value.
	values := r.URL.Query()["ids"]
	if len(values) != 1 || values[0] == "" {
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
		return nil, false
	}
	parts := strings.Split(values[0], ",")
	ids := make([]uuid.UUID, len(parts))
	for i, part := range parts {
		id, err := uuid.Parse(part)
		if err != nil {
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return nil, false
		}
		ids[i] = id
	}
	return ids, true
}

// listMyRecipesHandler answers GET /me/recipes with the whole collection of
// the logged-in user, without paging.
func listMyRecipesHandler(recipes RecipeService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, ok := actorFrom(w, r)
		if !ok {
			return
		}

		summaries, err := recipes.Collection(r.Context(), actor)
		if err != nil {
			writeRecipeError(w, "list my recipes", err)
			return
		}
		resp := apigen.RecipeCollection{Recipes: make([]apigen.RecipeSummary, len(summaries))}
		for i, s := range summaries {
			resp.Recipes[i] = newRecipeSummaryResponse(s)
		}
		writeJSON(w, http.StatusOK, resp)
	}
}

func saveRecipeHandler(recipes RecipeService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, id, ok := actorAndRecipeFrom(w, r)
		if !ok {
			return
		}

		if err := recipes.Save(r.Context(), actor, id); err != nil {
			writeRecipeError(w, "save recipe", err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func unsaveRecipeHandler(recipes RecipeService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, id, ok := actorAndRecipeFrom(w, r)
		if !ok {
			return
		}

		if err := recipes.Unsave(r.Context(), actor, id); err != nil {
			writeRecipeError(w, "unsave recipe", err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func replaceRecipeHandler(recipes RecipeService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, id, ok := actorAndRecipeFrom(w, r)
		if !ok {
			return
		}
		var req replaceRecipeRequest
		if !decodeBodyMax(w, r, &req, maxRecipeBodyBytes) {
			return
		}
		if req.BaseSeq == nil || req.Recipe == nil {
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return
		}

		rec, err := recipes.Replace(r.Context(), actor, id, *req.BaseSeq, newRecipeContent(*req.Recipe))
		if err != nil {
			writeRecipeError(w, "replace recipe", err)
			return
		}
		writeJSON(w, http.StatusOK, newRecipeResponse(rec))
	}
}

func deleteRecipeHandler(recipes RecipeService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, id, ok := actorAndRecipeFrom(w, r)
		if !ok {
			return
		}

		if err := recipes.Delete(r.Context(), actor, id); err != nil {
			writeRecipeError(w, "delete recipe", err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// convert turns an optional enum value of one string type into another, for
// example *apigen.RecipeCourse into *recipe.Course. It has two type
// parameters: To is named at the call, From is inferred from the argument.
// ~string means "any type whose underlying type is string", which every
// enum here is. Unknown values pass through unchanged; the service rejects
// them with the matching error code.
func convert[To, From ~string](v *From) *To {
	if v == nil {
		return nil
	}
	to := To(*v)
	return &to
}

// convertAll is convert for a list. It never returns nil, so a list that
// was left out becomes empty, and an empty list encodes as [] in JSON.
func convertAll[To, From ~string](vs []From) []To {
	out := make([]To, len(vs))
	for i, v := range vs {
		out[i] = To(v)
	}
	return out
}

// newRecipeContent translates the content of a request into the domain.
// It does not validate; recipe.Service does that and returns the error
// that names the field.
func newRecipeContent(c apigen.RecipeContent) recipe.Content {
	ingredients := make([]recipe.Ingredient, len(c.Ingredients))
	for i, in := range c.Ingredients {
		ingredients[i] = recipe.Ingredient{
			Name:     in.Name,
			Quantity: in.Quantity,
			Unit:     convert[recipe.IngredientUnit](in.Unit),
			Note:     in.Note,
			Optional: in.Optional != nil && *in.Optional,
			Section:  in.Section,
			Step:     in.Step,
		}
	}
	steps := make([]string, len(c.Steps))
	copy(steps, c.Steps)
	return recipe.Content{
		Title:           c.Title,
		Servings:        c.Servings,
		Visibility:      recipe.Visibility(c.Visibility),
		Description:     c.Description,
		SourceURL:       c.SourceURL,
		DurationMinutes: c.DurationMinutes,
		Course:          convert[recipe.Course](c.Course),
		Difficulty:      convert[recipe.Difficulty](c.Difficulty),
		Cuisine:         convert[recipe.Cuisine](c.Cuisine),
		Diets:           convertAll[recipe.Diet](c.Diets),
		Seasons:         convertAll[recipe.Season](c.Seasons),
		Ingredients:     ingredients,
		Steps:           steps,
	}
}

// newRecipeResponse translates the domain recipe into the Recipe schema of
// the API contract. Every list is [] when empty, never null, and the
// timestamps are converted to UTC.
func newRecipeResponse(rec recipe.Recipe) apigen.Recipe {
	ingredients := make([]apigen.RecipeIngredient, len(rec.Ingredients))
	for i, in := range rec.Ingredients {
		ingredients[i] = apigen.RecipeIngredient{
			Name:     in.Name,
			Quantity: in.Quantity,
			Unit:     convert[apigen.IngredientUnit](in.Unit),
			Note:     in.Note,
			Optional: in.Optional,
			Section:  in.Section,
			Step:     in.Step,
		}
	}
	steps := make([]string, len(rec.Steps))
	copy(steps, rec.Steps)

	var copiedFrom *apigen.RecipeOrigin
	if rec.CopiedFrom != nil {
		copiedFrom = &apigen.RecipeOrigin{
			RecipeID:   rec.CopiedFrom.RecipeID,
			AuthorName: rec.CopiedFrom.AuthorName,
		}
	}

	return apigen.Recipe{
		ID: rec.ID,
		Author: apigen.RecipeAuthor{
			ID:          rec.Author.ID,
			DisplayName: rec.Author.DisplayName,
			AvatarURL:   rec.Author.AvatarURL,
		},
		Title:           rec.Title,
		Servings:        rec.Servings,
		Visibility:      apigen.RecipeVisibility(rec.Visibility),
		Description:     rec.Description,
		SourceURL:       rec.SourceURL,
		DurationMinutes: rec.DurationMinutes,
		Course:          convert[apigen.RecipeCourse](rec.Course),
		Difficulty:      convert[apigen.RecipeDifficulty](rec.Difficulty),
		Cuisine:         convert[apigen.RecipeCuisine](rec.Cuisine),
		Diets:           convertAll[apigen.RecipeDiet](rec.Diets),
		Seasons:         convertAll[apigen.RecipeSeason](rec.Seasons),
		Ingredients:     ingredients,
		Steps:           steps,
		Locale:          apigen.Locale(rec.Locale),
		Saved:           rec.Saved,
		CopiedFrom:      copiedFrom,
		CreatedAt:       rec.CreatedAt.UTC(),
		UpdatedAt:       rec.UpdatedAt.UTC(),
		ServerSeq:       rec.ServerSeq,
		Image:           newRecipeImageResponse(rec.Image),
		ImageSeq:        rec.ImageSeq,
	}
}

// newRecipeImageResponse translates the image of a recipe; nil (null in
// JSON) if there is none.
func newRecipeImageResponse(img *recipe.Image) *apigen.RecipeImage {
	if img == nil {
		return nil
	}
	return &apigen.RecipeImage{
		ID:     img.ID,
		Width:  img.Width,
		Height: img.Height,
		FocusX: img.FocusX,
		FocusY: img.FocusY,
		Zoom:   img.Zoom,
	}
}

// newRecipeSummaryResponse translates one entry of the collection into the
// RecipeSummary schema. Like newRecipeResponse, every list is [] when empty
// and the timestamps are in UTC.
func newRecipeSummaryResponse(s recipe.Summary) apigen.RecipeSummary {
	names := make([]string, len(s.IngredientNames))
	copy(names, s.IngredientNames)
	return apigen.RecipeSummary{
		ID:        s.ID,
		ServerSeq: s.ServerSeq,
		Relations: convertAll[apigen.RecipeRelation](s.Relations),
		Author: apigen.RecipeAuthor{
			ID:          s.Author.ID,
			DisplayName: s.Author.DisplayName,
			AvatarURL:   s.Author.AvatarURL,
		},
		Visibility:      apigen.RecipeVisibility(s.Visibility),
		Title:           s.Title,
		Servings:        s.Servings,
		DurationMinutes: s.DurationMinutes,
		Course:          convert[apigen.RecipeCourse](s.Course),
		Difficulty:      convert[apigen.RecipeDifficulty](s.Difficulty),
		Cuisine:         convert[apigen.RecipeCuisine](s.Cuisine),
		Diets:           convertAll[apigen.RecipeDiet](s.Diets),
		Seasons:         convertAll[apigen.RecipeSeason](s.Seasons),
		IngredientNames: names,
		Saved:           s.Saved,
		SavedAt:         utcPtr(s.SavedAt),
		CreatedAt:       s.CreatedAt.UTC(),
		UpdatedAt:       s.UpdatedAt.UTC(),
		Image:           newRecipeImageResponse(s.Image),
		ImageSeq:        s.ImageSeq,
	}
}

// actorAndRecipeFrom returns the logged-in user and the recipe ID from the
// path. On failure it has answered already and returns false.
func actorAndRecipeFrom(w http.ResponseWriter, r *http.Request) (actor, recipeID uuid.UUID, ok bool) {
	actor, ok = actorFrom(w, r)
	if !ok {
		return uuid.Nil, uuid.Nil, false
	}
	recipeID, ok = pathUUID(w, r, "recipeId")
	if !ok {
		return uuid.Nil, uuid.Nil, false
	}
	return actor, recipeID, true
}

// writeRecipeError maps a domain error to its status and error code. Errors
// it does not know are logged and answered with 500.
func writeRecipeError(w http.ResponseWriter, op string, err error) {
	switch {
	case errors.Is(err, recipe.ErrNotFound):
		writeError(w, http.StatusNotFound, apigen.ErrorCodeRecipeNotFound)
	case errors.Is(err, recipe.ErrForbidden):
		writeError(w, http.StatusForbidden, apigen.ErrorCodeForbidden)
	case errors.Is(err, recipe.ErrPublicDisabled):
		writeError(w, http.StatusForbidden, apigen.ErrorCodeRecipePublicDisabled)
	case errors.Is(err, recipe.ErrOutdated):
		writeError(w, http.StatusConflict, apigen.ErrorCodeRecipeOutdated)
	case errors.Is(err, recipe.ErrIDTaken):
		writeError(w, http.StatusConflict, apigen.ErrorCodeRecipeIDTaken)
	case errors.Is(err, recipe.ErrImageOutdated):
		writeError(w, http.StatusConflict, apigen.ErrorCodeRecipeImageOutdated)
	case errors.Is(err, recipe.ErrImageNotFound):
		// The browser then also drops the image it has stored.
		w.Header().Set("Cache-Control", "no-store")
		writeError(w, http.StatusNotFound, apigen.ErrorCodeRecipeImageNotFound)
	case errors.Is(err, recipe.ErrImageNoSpace):
		// Not logged here: the service does, without a line per upload.
		writeError(w, http.StatusInsufficientStorage, apigen.ErrorCodeRecipeImageNoSpace)
	case errors.Is(err, recipe.ErrTooManyRecipes):
		writeError(w, http.StatusConflict, apigen.ErrorCodeTooManyRecipes)
	case errors.Is(err, recipe.ErrTooManySaves):
		writeError(w, http.StatusConflict, apigen.ErrorCodeTooManyRecipeSaves)
	// The own recipe is in the collection anyway, and too few or too many
	// IDs are a malformed request: neither has a code of its own.
	case errors.Is(err, recipe.ErrSaveOwn), errors.Is(err, recipe.ErrInvalidIDs):
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
	case errors.Is(err, recipe.ErrInvalidTitle):
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeRecipeTitleInvalid)
	case errors.Is(err, recipe.ErrInvalidServings):
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeRecipeServingsInvalid)
	case errors.Is(err, recipe.ErrInvalidVisibility):
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeRecipeVisibilityInvalid)
	case errors.Is(err, recipe.ErrInvalidField):
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeRecipeFieldInvalid)
	case errors.Is(err, recipe.ErrInvalidSteps):
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeRecipeStepsInvalid)
	case errors.Is(err, recipe.ErrInvalidIngredients):
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeRecipeIngredientsInvalid)
	case errors.Is(err, recipe.ErrImageInvalid):
		// The reason helps to find a bug in the app: it should never send
		// such an image.
		slog.Warn("recipes: "+op, "error", err)
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeRecipeImageInvalid)
	default:
		slog.Error("recipes: "+op, "error", err)
		writeError(w, http.StatusInternalServerError, apigen.ErrorCodeInternal)
	}
}
