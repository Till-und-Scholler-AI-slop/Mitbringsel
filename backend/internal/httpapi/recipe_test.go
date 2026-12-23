package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/config"
	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/recipe"
	"tuolino/internal/user"
)

var (
	testRecipeID = uuid.MustParse("0190a8c4-0000-7000-8000-0000000000d1")
	// testOriginID is the recipe testRecipe was copied from.
	testOriginID = uuid.MustParse("0190a8c4-0000-7000-8000-0000000000d2")
	testImageID  = uuid.MustParse("0190a8c4-0000-7000-8000-0000000000d3")
	recipeTime   = time.Date(2026, time.December, 18, 9, 30, 0, 0, testZone)
)

// fakeRecipes returns the configured recipe or error for every method and
// records the calls, so tests can check what the handler passed on.
type fakeRecipes struct {
	recipe recipe.Recipe
	// many is what GetMany returns, summaries what Collection returns.
	many      []recipe.Recipe
	summaries []recipe.Summary
	// created is what Create reports: true for a new recipe, false for a
	// repeated create.
	created bool
	err     error
	// imageState is what the changes of an image return, imageFile what
	// Open returns.
	imageState recipe.ImageState
	imageFile  string

	// calls lists the methods that were called, with their arguments.
	calls []string
	// gotNew is the NewRecipe of the last Create, gotContent the content of
	// the last Replace.
	gotNew     recipe.NewRecipe
	gotContent recipe.Content
	// gotIDs are the IDs of the last GetMany, as the handler passed them.
	gotIDs []uuid.UUID
	// gotImage is the upload of the last Put, gotCrop the crop of the last
	// SetCrop.
	gotImage recipe.NewImage
	gotCrop  recipe.Crop
}

func (f *fakeRecipes) record(format string, args ...any) {
	f.calls = append(f.calls, fmt.Sprintf(format, args...))
}

func (f *fakeRecipes) result() (recipe.Recipe, error) {
	if f.err != nil {
		return recipe.Recipe{}, f.err
	}
	return f.recipe, nil
}

func (f *fakeRecipes) Create(_ context.Context, actor uuid.UUID, in recipe.NewRecipe) (recipe.Recipe, bool, error) {
	f.record("Create %s %s", actor, in.ID)
	f.gotNew = in
	rec, err := f.result()
	return rec, f.created && err == nil, err
}

func (f *fakeRecipes) Get(_ context.Context, actor, id uuid.UUID) (recipe.Recipe, error) {
	f.record("Get %s %s", actor, id)
	return f.result()
}

func (f *fakeRecipes) Replace(_ context.Context, actor, id uuid.UUID, baseSeq int64, c recipe.Content) (recipe.Recipe, error) {
	f.record("Replace %s %s %d", actor, id, baseSeq)
	f.gotContent = c
	return f.result()
}

func (f *fakeRecipes) Delete(_ context.Context, actor, id uuid.UUID) error {
	f.record("Delete %s %s", actor, id)
	return f.err
}

func (f *fakeRecipes) GetMany(_ context.Context, actor uuid.UUID, ids []uuid.UUID) ([]recipe.Recipe, error) {
	f.record("GetMany %s %d", actor, len(ids))
	f.gotIDs = ids
	if f.err != nil {
		return nil, f.err
	}
	return f.many, nil
}

func (f *fakeRecipes) Collection(_ context.Context, actor uuid.UUID) ([]recipe.Summary, error) {
	f.record("Collection %s", actor)
	if f.err != nil {
		return nil, f.err
	}
	return f.summaries, nil
}

func (f *fakeRecipes) Save(_ context.Context, actor, id uuid.UUID) error {
	f.record("Save %s %s", actor, id)
	return f.err
}

func (f *fakeRecipes) Unsave(_ context.Context, actor, id uuid.UUID) error {
	f.record("Unsave %s %s", actor, id)
	return f.err
}

// testRecipeImage has a different value in every field, so two swapped ones
// show.
func testRecipeImage() *recipe.Image {
	return &recipe.Image{ID: testImageID, Width: 1600, Height: 1067, FocusX: 0.25, FocusY: 0.75, Zoom: 1.5}
}

// wantRecipeImageResponse is testRecipeImage as the API answers it.
func wantRecipeImageResponse() *apigen.RecipeImage {
	return &apigen.RecipeImage{ID: testImageID, Width: 1600, Height: 1067, FocusX: 0.25, FocusY: 0.75, Zoom: 1.5}
}

// testRecipe is a recipe with every field set, its times in testZone.
func testRecipe() recipe.Recipe {
	course := recipe.CourseMain
	difficulty := recipe.DifficultyMedium
	cuisine := recipe.CuisineItalian
	gram := recipe.IngredientUnitGram
	return recipe.Recipe{
		ID: testRecipeID,
		Author: recipe.Author{
			ID:          testUserID,
			DisplayName: "Anna Schäfer",
			AvatarURL:   ptr("https://example.com/anna.png"),
		},
		Content: recipe.Content{
			Title:           "Spaghetti mit Tomatensoße",
			Servings:        4,
			Visibility:      recipe.VisibilityHouseholds,
			Description:     ptr("Schnell und einfach."),
			SourceURL:       ptr("https://example.com/spaghetti"),
			DurationMinutes: ptr(30),
			Course:          &course,
			Difficulty:      &difficulty,
			Cuisine:         &cuisine,
			Diets:           []recipe.Diet{recipe.DietVegetarian, recipe.DietVegan},
			Seasons:         []recipe.Season{recipe.SeasonSummer},
			Ingredients: []recipe.Ingredient{
				{
					Name: "Spaghetti", Quantity: ptr(500.0), Unit: &gram, Note: ptr("Vollkorn"),
					Section: ptr("Für die Nudeln"), Step: ptr(1),
				},
				{Name: "Basilikum", Optional: true},
			},
			Steps: []string{"Nudeln kochen.", "Soße rühren."},
		},
		Locale:     "de",
		Saved:      true,
		CopiedFrom: &recipe.Origin{RecipeID: testOriginID, AuthorName: "Chloé O'Brien"},
		CreatedAt:  recipeTime,
		UpdatedAt:  recipeTime.Add(time.Hour),
		ServerSeq:  7,
		Image:      testRecipeImage(),
		ImageSeq:   9,
	}
}

// wantRecipeResponse is testRecipe as the API answers it.
func wantRecipeResponse() apigen.Recipe {
	course := apigen.RecipeCourseMain
	difficulty := apigen.RecipeDifficultyMedium
	cuisine := apigen.RecipeCuisineItalian
	gram := apigen.IngredientUnit("g")
	return apigen.Recipe{
		ID: testRecipeID,
		Author: apigen.RecipeAuthor{
			ID:          testUserID,
			DisplayName: "Anna Schäfer",
			AvatarURL:   ptr("https://example.com/anna.png"),
		},
		Title:           "Spaghetti mit Tomatensoße",
		Servings:        4,
		Visibility:      apigen.RecipeVisibilityHouseholds,
		Description:     ptr("Schnell und einfach."),
		SourceURL:       ptr("https://example.com/spaghetti"),
		DurationMinutes: ptr(30),
		Course:          &course,
		Difficulty:      &difficulty,
		Cuisine:         &cuisine,
		Diets:           []apigen.RecipeDiet{apigen.RecipeDietVegetarian, apigen.RecipeDietVegan},
		Seasons:         []apigen.RecipeSeason{apigen.RecipeSeasonSummer},
		Ingredients: []apigen.RecipeIngredient{
			{
				Name: "Spaghetti", Quantity: ptr(500.0), Unit: &gram, Note: ptr("Vollkorn"),
				Section: ptr("Für die Nudeln"), Step: ptr(1),
			},
			{Name: "Basilikum", Optional: true},
		},
		Steps:      []string{"Nudeln kochen.", "Soße rühren."},
		Locale:     apigen.LocaleDe,
		Saved:      true,
		CopiedFrom: &apigen.RecipeOrigin{RecipeID: testOriginID, AuthorName: "Chloé O'Brien"},
		CreatedAt:  recipeTime.UTC(),
		UpdatedAt:  recipeTime.Add(time.Hour).UTC(),
		ServerSeq:  7,
		Image:      wantRecipeImageResponse(),
		ImageSeq:   9,
	}
}

// fullRecipeContentJSON sets every field of RecipeContent, including values
// the service rejects (brunch, autumn twice), to show that the handler
// passes them on unchanged and leaves the validation to the service.
const fullRecipeContentJSON = `{
	"title": " Spaghetti ",
	"servings": 4,
	"visibility": "households",
	"description": "Schnell und einfach.",
	"sourceUrl": "https://example.com/spaghetti",
	"durationMinutes": 30,
	"course": "brunch",
	"difficulty": "medium",
	"cuisine": "italian",
	"diets": ["vegan"],
	"seasons": ["autumn", "autumn"],
	"ingredients": [
		{"name": "Spaghetti", "quantity": 500, "unit": "g", "note": "Vollkorn", "optional": false, "section": "Für die Nudeln", "step": 1},
		{"name": "Basilikum", "optional": true},
		{"name": "Salz", "unit": "bucket"}
	],
	"steps": ["Nudeln kochen.", "Soße rühren."]
}`

// wantFullRecipeContent is fullRecipeContentJSON in the domain.
func wantFullRecipeContent() recipe.Content {
	course := recipe.Course("brunch")
	difficulty := recipe.DifficultyMedium
	cuisine := recipe.CuisineItalian
	gram := recipe.IngredientUnitGram
	bucket := recipe.IngredientUnit("bucket")
	return recipe.Content{
		Title:           " Spaghetti ",
		Servings:        4,
		Visibility:      recipe.VisibilityHouseholds,
		Description:     ptr("Schnell und einfach."),
		SourceURL:       ptr("https://example.com/spaghetti"),
		DurationMinutes: ptr(30),
		Course:          &course,
		Difficulty:      &difficulty,
		Cuisine:         &cuisine,
		Diets:           []recipe.Diet{recipe.DietVegan},
		Seasons:         []recipe.Season{recipe.SeasonAutumn, recipe.SeasonAutumn},
		Ingredients: []recipe.Ingredient{
			{
				Name: "Spaghetti", Quantity: ptr(500.0), Unit: &gram, Note: ptr("Vollkorn"),
				Section: ptr("Für die Nudeln"), Step: ptr(1),
			},
			{Name: "Basilikum", Optional: true},
			{Name: "Salz", Unit: &bucket},
		},
		Steps: []string{"Nudeln kochen.", "Soße rühren."},
	}
}

// minimalRecipeContentJSON leaves out every field that may be left out.
const minimalRecipeContentJSON = `{"title":"Brot","servings":1,"visibility":"private"}`

// recipeDeps are the dependencies of a router that serves recipes to
// testUserID.
func recipeDeps(env config.Env, recipes RecipeService) Deps {
	return Deps{
		Env:      env,
		DB:       fakePinger{},
		Sessions: &fakeSessions{fakeValidator: fakeValidator{validToken: groupToken}},
		Users:    &fakeUsers{users: map[uuid.UUID]user.User{testUserID: testUser()}},
		Recipes:  recipes,
		// The same fake stands for both services, so calls has them all.
		RecipeImages: recipes.(RecipeImageService),
	}
}

// sendRecipeRequest sends a request with a valid session cookie of env
// through router.
func sendRecipeRequest(router http.Handler, env config.Env, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.AddCookie(&http.Cookie{Name: sessionCookieName(env), Value: groupToken})
	req.Header.Set("Content-Type", contentTypeOf(body))
	rec := httptest.NewRecorder()
	router.ServeHTTP(deadlineRecorder{rec}, req)
	return rec
}

// recipeRequest sends a request through a new development router with a
// valid session cookie, so routing, requireUser, the limiter and the
// handler run together.
func recipeRequest(t *testing.T, recipes RecipeService, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	router := NewRouter(recipeDeps(config.EnvDevelopment, recipes))
	return sendRecipeRequest(router, config.EnvDevelopment, method, path, body)
}

func recipePathFor() string { return "/api/v1/recipes/" + testRecipeID.String() }

func recipeSavePathFor() string { return recipePathFor() + "/save" }

// getRecipesPath is GET /recipes with the IDs as one comma-separated list.
func getRecipesPath(ids ...uuid.UUID) string {
	parts := make([]string, len(ids))
	for i, id := range ids {
		parts[i] = id.String()
	}
	return recipesPath + "?ids=" + strings.Join(parts, ",")
}

func createRecipeBody(content string) string {
	return fmt.Sprintf(`{"id":%q,"recipe":%s}`, testRecipeID, content)
}

func replaceRecipeBody(baseSeq int64, content string) string {
	return fmt.Sprintf(`{"baseSeq":%d,"recipe":%s}`, baseSeq, content)
}

// requireErrorCode fails unless rec is an error answer with this status and
// code.
func requireErrorCode(t *testing.T, rec *httptest.ResponseRecorder, status int, code apigen.ErrorCode) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status = %d, want %d (body %s)", rec.Code, status, rec.Body)
	}
	if got := errorCodeOf(t, rec); got != code {
		t.Errorf("code = %s, want %s", got, code)
	}
}

func TestCreateRecipe(t *testing.T) {
	t.Run("a new recipe is 201, a repeated create 200", func(t *testing.T) {
		for _, tt := range []struct {
			created bool
			want    int
		}{{true, http.StatusCreated}, {false, http.StatusOK}} {
			recipes := &fakeRecipes{recipe: testRecipe(), created: tt.created}

			rec := recipeRequest(t, recipes, http.MethodPost, recipesPath, createRecipeBody(minimalRecipeContentJSON))

			if rec.Code != tt.want {
				t.Errorf("created = %t: status = %d, want %d (body %s)", tt.created, rec.Code, tt.want, rec.Body)
			}
		}
	})

	t.Run("passes the ID and every field of the content on", func(t *testing.T) {
		recipes := &fakeRecipes{recipe: testRecipe(), created: true}

		recipeRequest(t, recipes, http.MethodPost, recipesPath, createRecipeBody(fullRecipeContentJSON))

		wantCall := fmt.Sprintf("Create %s %s", testUserID, testRecipeID)
		if len(recipes.calls) != 1 || recipes.calls[0] != wantCall {
			t.Fatalf("calls = %q, want [%q]", recipes.calls, wantCall)
		}
		if !reflect.DeepEqual(recipes.gotNew.Content, wantFullRecipeContent()) {
			t.Errorf("content = %+v\nwant      %+v", recipes.gotNew.Content, wantFullRecipeContent())
		}
	})

	t.Run("without an ID the service picks one", func(t *testing.T) {
		recipes := &fakeRecipes{recipe: testRecipe(), created: true}

		rec := recipeRequest(t, recipes, http.MethodPost, recipesPath, `{"recipe":`+minimalRecipeContentJSON+`}`)

		if rec.Code != http.StatusCreated || recipes.gotNew.ID != uuid.Nil {
			t.Errorf("status = %d, ID = %s, want 201 with the zero UUID", rec.Code, recipes.gotNew.ID)
		}
	})

	t.Run("left-out lists are empty, not nil", func(t *testing.T) {
		recipes := &fakeRecipes{recipe: testRecipe(), created: true}

		recipeRequest(t, recipes, http.MethodPost, recipesPath, createRecipeBody(minimalRecipeContentJSON))

		c := recipes.gotNew.Content
		if c.Title != "Brot" || c.Servings != 1 || c.Visibility != recipe.VisibilityPrivate {
			t.Errorf("title, servings, visibility = %q, %d, %q", c.Title, c.Servings, c.Visibility)
		}
		if c.Diets == nil || c.Seasons == nil || c.Ingredients == nil || c.Steps == nil ||
			len(c.Diets)+len(c.Seasons)+len(c.Ingredients)+len(c.Steps) != 0 {
			t.Errorf("diets, seasons, ingredients, steps = %#v, %#v, %#v, %#v, want empty",
				c.Diets, c.Seasons, c.Ingredients, c.Steps)
		}
		if c.Description != nil || c.SourceURL != nil || c.DurationMinutes != nil ||
			c.Course != nil || c.Difficulty != nil || c.Cuisine != nil {
			t.Errorf("optional fields = %+v, want all nil", c)
		}
	})

	t.Run("copiedFromId is passed on", func(t *testing.T) {
		recipes := &fakeRecipes{recipe: testRecipe(), created: true}
		body := fmt.Sprintf(`{"id":%q,"copiedFromId":%q,"recipe":%s}`, testRecipeID, testOriginID, minimalRecipeContentJSON)

		rec := recipeRequest(t, recipes, http.MethodPost, recipesPath, body)

		if rec.Code != http.StatusCreated || len(recipes.calls) != 1 {
			t.Fatalf("status = %d, calls = %q, want 201 and one create", rec.Code, recipes.calls)
		}
		if recipes.gotNew.CopiedFromID != testOriginID {
			t.Errorf("CopiedFromID = %s, want %s", recipes.gotNew.CopiedFromID, testOriginID)
		}
	})

	// copyBody is a create with this copyImage.
	copyBody := func(copyImage string) string {
		return fmt.Sprintf(`{"id":%q,"copiedFromId":%q,"copyImage":%s,"recipe":%s}`,
			testRecipeID, testOriginID, copyImage, minimalRecipeContentJSON)
	}

	t.Run("copyImage is passed on", func(t *testing.T) {
		recipes := &fakeRecipes{recipe: testRecipe(), created: true}
		body := copyBody(fmt.Sprintf(`{"id":%q,"originalId":%q,"focusX":0,"focusY":0.25,"zoom":2}`, testRecipeID, testOriginID))

		rec := recipeRequest(t, recipes, http.MethodPost, recipesPath, body)

		want := recipe.CopyImage{ID: testRecipeID, OriginalID: testOriginID, Crop: recipe.Crop{FocusX: 0, FocusY: 0.25, Zoom: 2}}
		if rec.Code != http.StatusCreated || recipes.gotNew.CopyImage == nil || *recipes.gotNew.CopyImage != want {
			t.Errorf("status = %d, CopyImage = %+v, want 201 and %+v", rec.Code, recipes.gotNew.CopyImage, want)
		}
	})

	for name, copyImage := range map[string]string{
		"without id":         fmt.Sprintf(`{"originalId":%q,"focusX":0,"focusY":0,"zoom":1}`, testOriginID),
		"nil id":             fmt.Sprintf(`{"id":%q,"originalId":%q,"focusX":0,"focusY":0,"zoom":1}`, uuid.Nil, testOriginID),
		"without originalId": fmt.Sprintf(`{"id":%q,"focusX":0,"focusY":0,"zoom":1}`, testRecipeID),
		"without a crop":     fmt.Sprintf(`{"id":%q,"originalId":%q}`, testRecipeID, testOriginID),
		"a boolean":          `true`,
	} {
		t.Run("an incomplete copyImage is 400: "+name, func(t *testing.T) {
			recipes := &fakeRecipes{recipe: testRecipe(), created: true}
			rec := recipeRequest(t, recipes, http.MethodPost, recipesPath, copyBody(copyImage))
			if rec.Code != http.StatusBadRequest || len(recipes.calls) != 0 {
				t.Errorf("status = %d, calls = %q, want 400 and none", rec.Code, recipes.calls)
			}
		})
	}

	// The service reads the zero UUID as "no copy", and the contract
	// ignores a copiedFromId that is not readable, so none of these is an
	// error.
	for _, body := range []string{
		`{"recipe":` + minimalRecipeContentJSON + `}`,
		`{"copiedFromId":null,"recipe":` + minimalRecipeContentJSON + `}`,
		`{"copiedFromId":"` + uuid.Nil.String() + `","recipe":` + minimalRecipeContentJSON + `}`,
	} {
		t.Run("no copy: "+body[:min(len(body), 40)], func(t *testing.T) {
			recipes := &fakeRecipes{recipe: testRecipe(), created: true}

			rec := recipeRequest(t, recipes, http.MethodPost, recipesPath, body)

			if rec.Code != http.StatusCreated || recipes.gotNew.CopiedFromID != uuid.Nil {
				t.Errorf("status = %d, CopiedFromID = %s, want 201 and the zero UUID", rec.Code, recipes.gotNew.CopiedFromID)
			}
		})
	}

	t.Run("an invalid copiedFromId is 400", func(t *testing.T) {
		recipes := &fakeRecipes{recipe: testRecipe(), created: true}

		rec := recipeRequest(t, recipes, http.MethodPost, recipesPath, `{"copiedFromId":"nope","recipe":`+minimalRecipeContentJSON+`}`)

		requireErrorCode(t, rec, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
		if len(recipes.calls) != 0 {
			t.Errorf("calls = %q, want none", recipes.calls)
		}
	})
}

func TestReplaceRecipe(t *testing.T) {
	t.Run("passes the ID, baseSeq and every field of the content on", func(t *testing.T) {
		recipes := &fakeRecipes{recipe: testRecipe()}

		rec := recipeRequest(t, recipes, http.MethodPut, recipePathFor(), replaceRecipeBody(6, fullRecipeContentJSON))

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200 (body %s)", rec.Code, rec.Body)
		}
		wantCall := fmt.Sprintf("Replace %s %s 6", testUserID, testRecipeID)
		if len(recipes.calls) != 1 || recipes.calls[0] != wantCall {
			t.Fatalf("calls = %q, want [%q]", recipes.calls, wantCall)
		}
		if !reflect.DeepEqual(recipes.gotContent, wantFullRecipeContent()) {
			t.Errorf("content = %+v\nwant      %+v", recipes.gotContent, wantFullRecipeContent())
		}
	})

	t.Run("baseSeq 0 is sent and passed on", func(t *testing.T) {
		recipes := &fakeRecipes{recipe: testRecipe()}

		recipeRequest(t, recipes, http.MethodPut, recipePathFor(), replaceRecipeBody(0, minimalRecipeContentJSON))

		wantCall := fmt.Sprintf("Replace %s %s 0", testUserID, testRecipeID)
		if len(recipes.calls) != 1 || recipes.calls[0] != wantCall {
			t.Errorf("calls = %q, want [%q]", recipes.calls, wantCall)
		}
	})

	t.Run("without baseSeq it is a broken request, not an outdated one", func(t *testing.T) {
		for _, body := range []string{
			`{"recipe":` + minimalRecipeContentJSON + `}`,
			`{"baseSeq":null,"recipe":` + minimalRecipeContentJSON + `}`,
		} {
			recipes := &fakeRecipes{recipe: testRecipe()}

			rec := recipeRequest(t, recipes, http.MethodPut, recipePathFor(), body)

			requireErrorCode(t, rec, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			if len(recipes.calls) != 0 {
				t.Errorf("body %s: calls = %q, want none", body, recipes.calls)
			}
		}
	})
}

func TestDeleteRecipe(t *testing.T) {
	recipes := &fakeRecipes{}

	rec := recipeRequest(t, recipes, http.MethodDelete, recipePathFor(), "")

	if rec.Code != http.StatusNoContent || rec.Body.Len() != 0 {
		t.Errorf("status = %d, body = %q, want 204 without body", rec.Code, rec.Body)
	}
	wantCall := fmt.Sprintf("Delete %s %s", testUserID, testRecipeID)
	if len(recipes.calls) != 1 || recipes.calls[0] != wantCall {
		t.Errorf("calls = %q, want [%q]", recipes.calls, wantCall)
	}
}

// testSummary is a collection entry with every field set, its times in
// testZone.
func testSummary() recipe.Summary {
	course := recipe.CourseMain
	difficulty := recipe.DifficultyMedium
	cuisine := recipe.CuisineItalian
	return recipe.Summary{
		ID:        testRecipeID,
		ServerSeq: 7,
		Relations: []recipe.Relation{recipe.RelationSaved, recipe.RelationHousehold},
		Author: recipe.Author{
			ID:          testUserID,
			DisplayName: "Anna Schäfer",
			AvatarURL:   ptr("https://example.com/anna.png"),
		},
		Visibility:      recipe.VisibilityHouseholds,
		Title:           "Spaghetti mit Tomatensoße",
		Servings:        4,
		DurationMinutes: ptr(30),
		Course:          &course,
		Difficulty:      &difficulty,
		Cuisine:         &cuisine,
		Diets:           []recipe.Diet{recipe.DietVegetarian, recipe.DietVegan},
		Seasons:         []recipe.Season{recipe.SeasonSummer},
		IngredientNames: []string{"Spaghetti", "Basilikum"},
		Saved:           true,
		SavedAt:         ptr(recipeTime.Add(2 * time.Hour)),
		CreatedAt:       recipeTime,
		UpdatedAt:       recipeTime.Add(time.Hour),
		Image:           testRecipeImage(),
		ImageSeq:        9,
	}
}

// wantSummaryResponse is testSummary as the API answers it.
func wantSummaryResponse() apigen.RecipeSummary {
	course := apigen.RecipeCourseMain
	difficulty := apigen.RecipeDifficultyMedium
	cuisine := apigen.RecipeCuisineItalian
	return apigen.RecipeSummary{
		ID:        testRecipeID,
		ServerSeq: 7,
		Relations: []apigen.RecipeRelation{apigen.RecipeRelationSaved, apigen.RecipeRelationHousehold},
		Author: apigen.RecipeAuthor{
			ID:          testUserID,
			DisplayName: "Anna Schäfer",
			AvatarURL:   ptr("https://example.com/anna.png"),
		},
		Visibility:      apigen.RecipeVisibilityHouseholds,
		Title:           "Spaghetti mit Tomatensoße",
		Servings:        4,
		DurationMinutes: ptr(30),
		Course:          &course,
		Difficulty:      &difficulty,
		Cuisine:         &cuisine,
		Diets:           []apigen.RecipeDiet{apigen.RecipeDietVegetarian, apigen.RecipeDietVegan},
		Seasons:         []apigen.RecipeSeason{apigen.RecipeSeasonSummer},
		IngredientNames: []string{"Spaghetti", "Basilikum"},
		Saved:           true,
		SavedAt:         ptr(recipeTime.Add(2 * time.Hour).UTC()),
		CreatedAt:       recipeTime.UTC(),
		UpdatedAt:       recipeTime.Add(time.Hour).UTC(),
		Image:           wantRecipeImageResponse(),
		ImageSeq:        9,
	}
}

func TestListMyRecipes(t *testing.T) {
	t.Run("answers every field of each entry", func(t *testing.T) {
		recipes := &fakeRecipes{summaries: []recipe.Summary{testSummary()}}

		rec := recipeRequest(t, recipes, http.MethodGet, myRecipesPath, "")

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200 (body %s)", rec.Code, rec.Body)
		}
		wantCall := fmt.Sprintf("Collection %s", testUserID)
		if len(recipes.calls) != 1 || recipes.calls[0] != wantCall {
			t.Errorf("calls = %q, want [%q]", recipes.calls, wantCall)
		}
		requireUTCTimestamps(t, rec.Body.Bytes())
		var got apigen.RecipeCollection
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("decode body %s: %v", rec.Body, err)
		}
		want := apigen.RecipeCollection{Recipes: []apigen.RecipeSummary{wantSummaryResponse()}}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("collection = %+v\nwant         %+v", got, want)
		}
	})

	t.Run("an empty collection is []", func(t *testing.T) {
		for _, summaries := range [][]recipe.Summary{nil, {}} {
			rec := recipeRequest(t, &fakeRecipes{summaries: summaries}, http.MethodGet, myRecipesPath, "")

			if got := strings.TrimSpace(rec.Body.String()); rec.Code != http.StatusOK || got != `{"recipes":[]}` {
				t.Errorf("status = %d, body = %s, want 200 and {\"recipes\":[]}", rec.Code, got)
			}
		}
	})

	t.Run("empty fields are null or [], never left out", func(t *testing.T) {
		bare := recipe.Summary{
			ID:         testRecipeID,
			ServerSeq:  1,
			Relations:  []recipe.Relation{recipe.RelationMine},
			Author:     recipe.Author{ID: testUserID, DisplayName: "Anna Schäfer"},
			Visibility: recipe.VisibilityPrivate,
			Title:      "Brot",
			Servings:   1,
			CreatedAt:  recipeTime,
			UpdatedAt:  recipeTime,
		}

		rec := recipeRequest(t, &fakeRecipes{summaries: []recipe.Summary{bare}}, http.MethodGet, myRecipesPath, "")

		var raw struct {
			Recipes []map[string]json.RawMessage `json:"recipes"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil || len(raw.Recipes) != 1 {
			t.Fatalf("decode body %s: %v", rec.Body, err)
		}
		want := map[string]string{
			"durationMinutes": "null", "course": "null", "difficulty": "null", "cuisine": "null",
			"diets": "[]", "seasons": "[]", "ingredientNames": "[]", "relations": `["mine"]`,
			"saved": "false", "savedAt": "null", "image": "null", "imageSeq": "0",
		}
		for key, value := range want {
			if got, ok := raw.Recipes[0][key]; !ok || string(got) != value {
				t.Errorf("%s = %s (present %t), want %s", key, got, ok, value)
			}
		}
	})
}

func TestGetRecipes(t *testing.T) {
	otherID := uuid.MustParse("0190a8c4-0000-7000-8000-0000000000d3")

	t.Run("passes every ID on in order, duplicates included", func(t *testing.T) {
		recipes := &fakeRecipes{many: []recipe.Recipe{testRecipe()}}

		rec := recipeRequest(t, recipes, http.MethodGet, getRecipesPath(otherID, testRecipeID, otherID), "")

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200 (body %s)", rec.Code, rec.Body)
		}
		// Removing duplicates and the limit are the service's job.
		want := []uuid.UUID{otherID, testRecipeID, otherID}
		if !reflect.DeepEqual(recipes.gotIDs, want) {
			t.Errorf("ids = %v, want %v", recipes.gotIDs, want)
		}
		requireUTCTimestamps(t, rec.Body.Bytes())
		var got apigen.RecipeList
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("decode body %s: %v", rec.Body, err)
		}
		wantList := apigen.RecipeList{Recipes: []apigen.Recipe{wantRecipeResponse()}}
		if !reflect.DeepEqual(got, wantList) {
			t.Errorf("list = %+v\nwant   %+v", got, wantList)
		}
	})

	t.Run("more than the limit still reaches the service", func(t *testing.T) {
		// 60 IDs with 10 duplicates are allowed (contract), so the handler
		// must not count them itself.
		ids := make([]uuid.UUID, recipe.MaxRecipesPerFetch+10)
		for i := range ids {
			ids[i] = uuid.New()
		}
		recipes := &fakeRecipes{}

		rec := recipeRequest(t, recipes, http.MethodGet, getRecipesPath(ids...), "")

		if rec.Code != http.StatusOK || len(recipes.gotIDs) != len(ids) {
			t.Errorf("status = %d, ids passed = %d, want 200 and %d", rec.Code, len(recipes.gotIDs), len(ids))
		}
	})

	t.Run("none readable is []", func(t *testing.T) {
		for _, many := range [][]recipe.Recipe{nil, {}} {
			rec := recipeRequest(t, &fakeRecipes{many: many}, http.MethodGet, getRecipesPath(testRecipeID), "")

			if got := strings.TrimSpace(rec.Body.String()); rec.Code != http.StatusOK || got != `{"recipes":[]}` {
				t.Errorf("status = %d, body = %s, want 200 and {\"recipes\":[]}", rec.Code, got)
			}
		}
	})

	for _, tt := range []struct{ name, query string }{
		{"no ids", ""},
		{"empty ids", "?ids="},
		{"an invalid ID", "?ids=" + testRecipeID.String() + ",nope"},
		{"an empty entry", "?ids=" + testRecipeID.String() + ","},
		{"a space after the comma", "?ids=" + testRecipeID.String() + ",%20" + otherID.String()},
		{"ids twice", "?ids=" + testRecipeID.String() + "&ids=" + otherID.String()},
	} {
		t.Run(tt.name+" is 400", func(t *testing.T) {
			recipes := &fakeRecipes{}

			rec := recipeRequest(t, recipes, http.MethodGet, recipesPath+tt.query, "")

			requireErrorCode(t, rec, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			if len(recipes.calls) != 0 {
				t.Errorf("calls = %q, want none", recipes.calls)
			}
		})
	}
}

func TestSaveRecipe(t *testing.T) {
	for _, tt := range []struct {
		method, wantCall string
	}{
		{http.MethodPut, fmt.Sprintf("Save %s %s", testUserID, testRecipeID)},
		{http.MethodDelete, fmt.Sprintf("Unsave %s %s", testUserID, testRecipeID)},
	} {
		t.Run(tt.method, func(t *testing.T) {
			recipes := &fakeRecipes{}

			rec := recipeRequest(t, recipes, tt.method, recipeSavePathFor(), "")

			if rec.Code != http.StatusNoContent || rec.Body.Len() != 0 {
				t.Errorf("status = %d, body = %q, want 204 without body", rec.Code, rec.Body)
			}
			if len(recipes.calls) != 1 || recipes.calls[0] != tt.wantCall {
				t.Errorf("calls = %q, want [%q]", recipes.calls, tt.wantCall)
			}
		})
	}
}

func TestRecipeResponses(t *testing.T) {
	tests := []struct {
		name     string
		method   string
		path     string
		body     string
		wantCall string
	}{
		{
			name: "create", method: http.MethodPost, path: recipesPath, body: createRecipeBody(minimalRecipeContentJSON),
			wantCall: fmt.Sprintf("Create %s %s", testUserID, testRecipeID),
		},
		{
			name: "get", method: http.MethodGet, path: recipePathFor(),
			wantCall: fmt.Sprintf("Get %s %s", testUserID, testRecipeID),
		},
		{
			name: "replace", method: http.MethodPut, path: recipePathFor(), body: replaceRecipeBody(6, minimalRecipeContentJSON),
			wantCall: fmt.Sprintf("Replace %s %s 6", testUserID, testRecipeID),
		},
	}

	for _, tt := range tests {
		t.Run(tt.name+" answers every field", func(t *testing.T) {
			recipes := &fakeRecipes{recipe: testRecipe(), created: true}

			rec := recipeRequest(t, recipes, tt.method, tt.path, tt.body)

			if rec.Code/100 != 2 {
				t.Fatalf("status = %d (body %s)", rec.Code, rec.Body)
			}
			if len(recipes.calls) != 1 || recipes.calls[0] != tt.wantCall {
				t.Errorf("calls = %q, want [%q]", recipes.calls, tt.wantCall)
			}
			requireUTCTimestamps(t, rec.Body.Bytes())
			var got apigen.Recipe
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatalf("decode body %s: %v", rec.Body, err)
			}
			if !reflect.DeepEqual(got, wantRecipeResponse()) {
				t.Errorf("recipe = %+v\nwant     %+v", got, wantRecipeResponse())
			}
		})
	}

	t.Run("empty fields are null or [], never left out", func(t *testing.T) {
		bare := recipe.Recipe{
			ID:        testRecipeID,
			Author:    recipe.Author{ID: testUserID, DisplayName: "Anna Schäfer"},
			Content:   recipe.Content{Title: "Brot", Servings: 1, Visibility: recipe.VisibilityPrivate},
			Locale:    "en",
			CreatedAt: recipeTime,
			UpdatedAt: recipeTime,
			ServerSeq: 1,
		}

		rec := recipeRequest(t, &fakeRecipes{recipe: bare}, http.MethodGet, recipePathFor(), "")

		var raw map[string]json.RawMessage
		if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
			t.Fatalf("decode body %s: %v", rec.Body, err)
		}
		want := map[string]string{
			"description": "null", "sourceUrl": "null", "durationMinutes": "null",
			"course": "null", "difficulty": "null", "cuisine": "null", "copiedFrom": "null",
			"diets": "[]", "seasons": "[]", "ingredients": "[]", "steps": "[]",
			"saved": "false", "image": "null", "imageSeq": "0",
		}
		for key, value := range want {
			if got, ok := raw[key]; !ok || string(got) != value {
				t.Errorf("%s = %s (present %t), want %s", key, got, ok, value)
			}
		}
		var author map[string]json.RawMessage
		if err := json.Unmarshal(raw["author"], &author); err != nil {
			t.Fatalf("decode author %s: %v", raw["author"], err)
		}
		if got, ok := author["avatarUrl"]; !ok || string(got) != "null" {
			t.Errorf("author.avatarUrl = %s (present %t), want null", got, ok)
		}
	})

	t.Run("an ingredient's empty fields are null", func(t *testing.T) {
		withIngredient := testRecipe()
		withIngredient.Ingredients = []recipe.Ingredient{{Name: "Salz"}}

		rec := recipeRequest(t, &fakeRecipes{recipe: withIngredient}, http.MethodGet, recipePathFor(), "")

		var raw struct {
			Ingredients []map[string]json.RawMessage `json:"ingredients"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil || len(raw.Ingredients) != 1 {
			t.Fatalf("decode body %s: %v", rec.Body, err)
		}
		for _, key := range []string{"quantity", "unit", "note", "section", "step"} {
			if got, ok := raw.Ingredients[0][key]; !ok || string(got) != "null" {
				t.Errorf("%s = %s (present %t), want null", key, got, ok)
			}
		}
		if got := string(raw.Ingredients[0]["optional"]); got != "false" {
			t.Errorf("optional = %s, want false", got)
		}
	})
}

// recipeRoute is one route of the recipes with a body that gets through to
// the service.
type recipeRoute struct {
	method, path, body string
}

// allRecipeRoutes lists the recipe routes of the contract. The ones of the
// image come from recipe_image_test.go.
func allRecipeRoutes() []recipeRoute {
	return append([]recipeRoute{
		{http.MethodPost, recipesPath, createRecipeBody(minimalRecipeContentJSON)},
		{http.MethodGet, recipePathFor(), ""},
		{http.MethodPut, recipePathFor(), replaceRecipeBody(1, minimalRecipeContentJSON)},
		{http.MethodDelete, recipePathFor(), ""},
		{http.MethodGet, getRecipesPath(testRecipeID), ""},
		{http.MethodGet, myRecipesPath, ""},
		{http.MethodPut, recipeSavePathFor(), ""},
		{http.MethodDelete, recipeSavePathFor(), ""},
	}, recipeImageRoutes()...)
}

// TestRecipeErrors makes sure every error of the service ends as its own
// status and code, so none of them turns into a 500.
func TestRecipeErrors(t *testing.T) {
	errorCases := []struct {
		err    error
		status int
		code   apigen.ErrorCode
	}{
		{recipe.ErrNotFound, http.StatusNotFound, apigen.ErrorCodeRecipeNotFound},
		{recipe.ErrForbidden, http.StatusForbidden, apigen.ErrorCodeForbidden},
		{recipe.ErrPublicDisabled, http.StatusForbidden, apigen.ErrorCodeRecipePublicDisabled},
		{recipe.ErrOutdated, http.StatusConflict, apigen.ErrorCodeRecipeOutdated},
		{recipe.ErrIDTaken, http.StatusConflict, apigen.ErrorCodeRecipeIDTaken},
		{recipe.ErrImageInvalid, http.StatusBadRequest, apigen.ErrorCodeRecipeImageInvalid},
		{recipe.ErrImageOutdated, http.StatusConflict, apigen.ErrorCodeRecipeImageOutdated},
		{recipe.ErrImageNotFound, http.StatusNotFound, apigen.ErrorCodeRecipeImageNotFound},
		{recipe.ErrImageNoSpace, http.StatusInsufficientStorage, apigen.ErrorCodeRecipeImageNoSpace},
		{recipe.ErrTooManyRecipes, http.StatusConflict, apigen.ErrorCodeTooManyRecipes},
		{recipe.ErrTooManySaves, http.StatusConflict, apigen.ErrorCodeTooManyRecipeSaves},
		{recipe.ErrSaveOwn, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest},
		{recipe.ErrInvalidIDs, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest},
		{recipe.ErrInvalidTitle, http.StatusBadRequest, apigen.ErrorCodeRecipeTitleInvalid},
		{recipe.ErrInvalidServings, http.StatusBadRequest, apigen.ErrorCodeRecipeServingsInvalid},
		{recipe.ErrInvalidVisibility, http.StatusBadRequest, apigen.ErrorCodeRecipeVisibilityInvalid},
		{recipe.ErrInvalidField, http.StatusBadRequest, apigen.ErrorCodeRecipeFieldInvalid},
		{recipe.ErrInvalidSteps, http.StatusBadRequest, apigen.ErrorCodeRecipeStepsInvalid},
		{recipe.ErrInvalidIngredients, http.StatusBadRequest, apigen.ErrorCodeRecipeIngredientsInvalid},
		{errors.New("connection lost"), http.StatusInternalServerError, apigen.ErrorCodeInternal},
	}
	for _, ec := range errorCases {
		for _, route := range allRecipeRoutes() {
			t.Run(route.method+" "+route.path+" "+ec.err.Error(), func(t *testing.T) {
				// Wrapped like the validation does, so errors.Is is needed.
				recipes := &fakeRecipes{err: fmt.Errorf("%w: detail", ec.err)}

				rec := recipeRequest(t, recipes, route.method, route.path, route.body)

				requireErrorCode(t, rec, ec.status, ec.code)
			})
		}
	}
}

func TestRecipeBadRequests(t *testing.T) {
	t.Run("an invalid recipe ID is 400", func(t *testing.T) {
		for _, route := range []struct{ method, path string }{
			{http.MethodGet, recipesPath + "/not-a-uuid"},
			{http.MethodPut, recipesPath + "/not-a-uuid"},
			{http.MethodDelete, recipesPath + "/not-a-uuid"},
			{http.MethodPut, recipesPath + "/not-a-uuid/save"},
			{http.MethodDelete, recipesPath + "/not-a-uuid/save"},
			{http.MethodPut, recipesPath + "/not-a-uuid/image"},
			{http.MethodDelete, recipesPath + "/not-a-uuid/image?baseSeq=1"},
			{http.MethodPut, recipesPath + "/not-a-uuid/image/crop"},
			{http.MethodGet, recipesPath + "/not-a-uuid/images/" + testImageID.String() + "/large"},
		} {
			recipes := &fakeRecipes{recipe: testRecipe()}

			rec := recipeRequest(t, recipes, route.method, route.path, replaceRecipeBody(1, minimalRecipeContentJSON))

			requireErrorCode(t, rec, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			if len(recipes.calls) != 0 {
				t.Errorf("%s %s: calls = %q, want none", route.method, route.path, recipes.calls)
			}
		}
	})

	// Every body has a baseSeq, so PUT fails for the reason named and not
	// for a missing baseSeq; POST ignores it.
	tooLarge := `{"title":"` + strings.Repeat("a", maxRecipeBodyBytes) + `"}`
	bodies := []struct {
		name, body string
	}{
		{"broken JSON", `{"baseSeq":1,"recipe":`},
		{"a wrong type", `{"baseSeq":1,"recipe":{"title":42}}`},
		{"an invalid ingredient unit type", `{"baseSeq":1,"recipe":{"ingredients":[{"name":"Salz","unit":3}]}}`},
		{"a body over 512 KiB", `{"baseSeq":1,"recipe":` + tooLarge + `}`},
		{"no recipe", `{"baseSeq":1}`},
		{"a null recipe", `{"baseSeq":1,"recipe":null}`},
	}
	for _, route := range []struct{ method, path string }{
		{http.MethodPost, recipesPath},
		{http.MethodPut, recipePathFor()},
	} {
		for _, b := range bodies {
			t.Run(route.method+" with "+b.name, func(t *testing.T) {
				recipes := &fakeRecipes{recipe: testRecipe(), created: true}

				rec := recipeRequest(t, recipes, route.method, route.path, b.body)

				requireErrorCode(t, rec, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
				if len(recipes.calls) != 0 {
					t.Errorf("calls = %q, want none", recipes.calls)
				}
			})
		}
	}

	// The nil UUID would make the service pick a new ID on every repeat.
	for _, id := range []string{"not-a-uuid", uuid.Nil.String()} {
		t.Run("the ID "+id+" in the create body is 400", func(t *testing.T) {
			recipes := &fakeRecipes{recipe: testRecipe(), created: true}

			rec := recipeRequest(t, recipes, http.MethodPost, recipesPath, `{"id":"`+id+`","recipe":`+minimalRecipeContentJSON+`}`)

			requireErrorCode(t, rec, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			if len(recipes.calls) != 0 {
				t.Errorf("calls = %q, want none", recipes.calls)
			}
		})
	}

	t.Run("a big recipe under the limit gets through", func(t *testing.T) {
		recipes := &fakeRecipes{recipe: testRecipe(), created: true}
		steps := make([]string, recipe.MaxSteps)
		for i := range steps {
			steps[i] = fmt.Sprintf("%q", strings.Repeat("ü", recipe.MaxStepLength))
		}
		body := createRecipeBody(`{"title":"Groß","servings":1,"visibility":"private","steps":[` + strings.Join(steps, ",") + `]}`)

		rec := recipeRequest(t, recipes, http.MethodPost, recipesPath, body)

		if rec.Code != http.StatusCreated {
			t.Errorf("status = %d for %d bytes, want 201", rec.Code, len(body))
		}
	})
}

func TestRecipeRoutes(t *testing.T) {
	routes := allRecipeRoutes()

	t.Run("require a session", func(t *testing.T) {
		for _, route := range routes {
			recipes := &fakeRecipes{recipe: testRecipe(), created: true}
			router := NewRouter(recipeDeps(config.EnvDevelopment, recipes))
			req := httptest.NewRequest(route.method, route.path, strings.NewReader(route.body))
			rec := httptest.NewRecorder()

			router.ServeHTTP(rec, req)

			if rec.Code != http.StatusUnauthorized || len(recipes.calls) != 0 {
				t.Errorf("%s %s: status = %d, calls = %q, want 401 and none", route.method, route.path, rec.Code, recipes.calls)
			}
		}
	})

	// A wrong method on a recipe path is a 405 that names the right ones.
	wrongMethods := []struct {
		method    string
		path      string
		wantAllow string
	}{
		{http.MethodPatch, recipesPath, "POST, GET"},
		{http.MethodPost, myRecipesPath, "GET"},
		{http.MethodPost, recipePathFor(), "GET, PUT, DELETE"},
		{http.MethodGet, recipeSavePathFor(), "PUT, DELETE"},
		{http.MethodGet, recipeImagePathFor(), "PUT, DELETE"},
		{http.MethodDelete, recipeImageCropPathFor(), "PUT"},
		{http.MethodPut, recipeImageFilePathFor("large"), "GET"},
	}

	t.Run("wrong method → 405 with Allow", func(t *testing.T) {
		for _, tt := range wrongMethods {
			recipes := &fakeRecipes{recipe: testRecipe(), created: true}
			router := NewRouter(recipeDeps(config.EnvDevelopment, recipes))

			rec := sendRecipeRequest(router, config.EnvDevelopment, tt.method, tt.path, "")

			if rec.Code != http.StatusMethodNotAllowed {
				t.Errorf("%s %s: status = %d, want 405", tt.method, tt.path, rec.Code)
			}
			if got := rec.Header().Get("Allow"); got != tt.wantAllow {
				t.Errorf("%s %s: Allow = %q, want %q", tt.method, tt.path, got, tt.wantAllow)
			}
			if len(recipes.calls) != 0 {
				t.Errorf("%s %s: calls = %q, want none", tt.method, tt.path, recipes.calls)
			}
		}
	})

	// Recipes are released (#285): every environment routes them, the
	// same image runs everywhere.
	for _, env := range []config.Env{config.EnvDevelopment, config.EnvStaging, config.EnvProduction} {
		t.Run(string(env), func(t *testing.T) {
			for _, route := range routes {
				recipes := &fakeRecipes{recipe: testRecipe(), created: true}
				router := NewRouter(recipeDeps(env, recipes))

				rec := sendRecipeRequest(router, env, route.method, route.path, route.body)

				if rec.Code/100 != 2 || len(recipes.calls) != 1 {
					t.Errorf("%s %s: status = %d, calls = %q, want success and one call",
						route.method, route.path, rec.Code, recipes.calls)
				}
			}
		})
	}
}

func TestRecipeWrites_rateLimitedPerUser(t *testing.T) {
	recipes := &fakeRecipes{recipe: testRecipe(), created: true}
	router := NewRouter(recipeDeps(config.EnvDevelopment, recipes))
	// sendFrom sends as the same logged-in user from the given address.
	sendFrom := func(ip, method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.RemoteAddr = ip + ":1234"
		req.AddCookie(&http.Cookie{Name: sessionCookieName(config.EnvDevelopment), Value: groupToken})
		req.Header.Set("Content-Type", contentTypeOf(body))
		rec := httptest.NewRecorder()
		router.ServeHTTP(deadlineRecorder{rec}, req)
		return rec
	}
	writes := []struct{ method, path, body string }{
		{http.MethodPost, recipesPath, createRecipeBody(minimalRecipeContentJSON)},
		{http.MethodPut, recipePathFor(), replaceRecipeBody(1, minimalRecipeContentJSON)},
		{http.MethodDelete, recipePathFor(), ""},
		{http.MethodPut, recipeSavePathFor(), ""},
		{http.MethodDelete, recipeSavePathFor(), ""},
		{http.MethodPut, recipeImageCropPathFor(), setCropBody},
		{http.MethodDelete, recipeImagePathFor() + "?baseSeq=9", ""},
	}

	// All writes share one budget, except uploads of images.
	for i := range recipeWriteRateLimit {
		w := writes[i%len(writes)]
		if rec := sendFrom("192.0.2.1", w.method, w.path, w.body); rec.Code/100 != 2 {
			t.Fatalf("write %d (%s): status = %d", i+1, w.method, rec.Code)
		}
	}
	// The same user from another address is still the same user, so the
	// budget belongs to the user and not to the address.
	for _, w := range writes {
		requireRateLimited(t, sendFrom("192.0.2.2", w.method, w.path, w.body))
	}
	if len(recipes.calls) != recipeWriteRateLimit {
		t.Errorf("service calls = %d, want %d", len(recipes.calls), recipeWriteRateLimit)
	}

	// Uploads have a budget of their own, which is full until now.
	for i := range recipeImageUploadRateLimit {
		if rec := sendFrom("192.0.2.1", http.MethodPut, recipeImagePathFor(), uploadBody()); rec.Code != http.StatusOK {
			t.Fatalf("upload %d: status = %d", i+1, rec.Code)
		}
	}
	requireRateLimited(t, sendFrom("192.0.2.2", http.MethodPut, recipeImagePathFor(), uploadBody()))

	// Reading is not limited.
	for _, path := range []string{recipePathFor(), getRecipesPath(testRecipeID), myRecipesPath, recipeImageFilePathFor("preview")} {
		if rec := sendFrom("192.0.2.1", http.MethodGet, path, ""); rec.Code != http.StatusOK {
			t.Errorf("GET %s after the limit: status = %d, want 200", path, rec.Code)
		}
	}
}

// TestCreateRecipe_copyImageCountsAsUpload: a copy with its image writes the
// same files as an upload, so both share one budget. A copy without it does
// not use it up.
func TestCreateRecipe_copyImageCountsAsUpload(t *testing.T) {
	recipes := &fakeRecipes{recipe: testRecipe(), created: true}
	router := NewRouter(recipeDeps(config.EnvDevelopment, recipes))
	send := func(method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.AddCookie(&http.Cookie{Name: sessionCookieName(config.EnvDevelopment), Value: groupToken})
		req.Header.Set("Content-Type", contentTypeOf(body))
		rec := httptest.NewRecorder()
		router.ServeHTTP(deadlineRecorder{rec}, req)
		return rec
	}
	withImage := fmt.Sprintf(`{"copiedFromId":%q,"copyImage":{"id":%q,"originalId":%q,"focusX":0,"focusY":0,"zoom":1},"recipe":%s}`,
		testOriginID, testRecipeID, testOriginID, minimalRecipeContentJSON)

	for i := range recipeImageUploadRateLimit - 1 {
		if rec := send(http.MethodPost, recipesPath, withImage); rec.Code != http.StatusCreated {
			t.Fatalf("copy %d: status = %d, want 201", i+1, rec.Code)
		}
	}
	if rec := send(http.MethodPut, recipeImagePathFor(), uploadBody()); rec.Code != http.StatusOK {
		t.Fatalf("upload: status = %d, want 200", rec.Code)
	}
	calls := len(recipes.calls)
	requireRateLimited(t, send(http.MethodPost, recipesPath, withImage))
	if len(recipes.calls) != calls {
		t.Error("the refused copy reached the service")
	}
	if rec := send(http.MethodPost, recipesPath, createRecipeBody(minimalRecipeContentJSON)); rec.Code != http.StatusCreated {
		t.Errorf("recipe without an image: status = %d, want 201", rec.Code)
	}
}
