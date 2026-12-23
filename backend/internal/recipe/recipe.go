package recipe

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/google/uuid"
)

// Limits of a recipe. Lengths are in characters, not bytes. Migration 00014
// checks the same limits as a safety net.
const (
	MaxTitleLength       = 100
	MinServings          = 1
	MaxServings          = 100
	MaxDescriptionLength = 1000
	MaxSourceURLLength   = 2000
	MaxDurationMinutes   = 1440
	MaxSteps             = 50
	MaxStepLength        = 2000
	// MinIngredients is an assumption of the concept (#285, not confirmed
	// by the owner): only the title is required, so a recipe may have no
	// ingredients yet. Setting it to 1 makes ingredients required; the
	// contract (RecipeContent.ingredients) and the case "no ingredients" in
	// api/testdata/recipe_content.json change with it.
	MinIngredients = 0
	MaxIngredients = 100
	// MaxIngredientNameLength and MaxQuantity are the limits of an item
	// (item.MaxNameLength, item.MaxQuantity), so every ingredient can go
	// onto a shopping list as it is. A test keeps them equal.
	MaxIngredientNameLength = 100
	MaxQuantity             = 100_000
	MaxIngredientNoteLength = 200
	MaxSectionLength        = 50
)

// MaxRecipesPerUser caps the recipes one user can write, so nobody can fill
// the table by creating recipes in a loop.
const MaxRecipesPerUser = 200

// MaxSavesPerUser caps the saved recipes of one user. Only saves the user
// may read count: one that became unreadable cannot be seen, so it could
// not be removed to make room.
const MaxSavesPerUser = 500

// MaxRecipesPerFetch caps the IDs of one GetMany, counted after removing
// duplicates (the contract of getRecipes).
const MaxRecipesPerFetch = 50

// Errors of the service. Each one stands for one error code of the API
// (mapped in httpapi).
var (
	// ErrNotFound means the recipe does not exist or the actor may not read
	// it. Both look the same, so nobody can find out which recipes exist by
	// trying IDs (docs/auth.md).
	ErrNotFound = errors.New("recipe not found")
	// ErrForbidden means the actor may read the recipe but is not its
	// author, so they may not change or delete it.
	ErrForbidden = errors.New("only the author may change a recipe")
	// ErrOutdated means the recipe was saved since the version the actor
	// started from; nothing was changed.
	ErrOutdated = errors.New("recipe changed in the meantime")
	// ErrIDTaken means another user's recipe already has the ID the client
	// chose.
	ErrIDTaken = errors.New("recipe ID already taken")
	// ErrTooManyRecipes means the actor already has MaxRecipesPerUser
	// recipes.
	ErrTooManyRecipes = errors.New("too many recipes")
	// ErrSaveOwn means the actor tried to save their own recipe; it is in
	// their collection anyway.
	ErrSaveOwn = errors.New("cannot save an own recipe")
	// ErrTooManySaves means the actor already saved MaxSavesPerUser recipes
	// they may read.
	ErrTooManySaves = errors.New("too many saved recipes")
	// ErrInvalidIDs means a GetMany got no ID or more than
	// MaxRecipesPerFetch different ones.
	ErrInvalidIDs = errors.New("invalid number of recipe IDs")
)

// errOriginalGone means the original of a copy was deleted while Insert
// stored the copy. It never leaves the package: Create then stores the copy
// without its link.
var errOriginalGone = errors.New("original of the copy deleted meanwhile")

// Errors of the validation. Each one stands for one error code of the API
// (mapped in httpapi); the wrapped text names the field and the problem.
var (
	// ErrInvalidTitle means the title is empty or too long after trimming.
	ErrInvalidTitle = errors.New("invalid recipe title")
	// ErrInvalidServings means the servings are outside MinServings to
	// MaxServings.
	ErrInvalidServings = errors.New("invalid recipe servings")
	// ErrInvalidVisibility means the visibility is not one of the fixed set.
	ErrInvalidVisibility = errors.New("invalid recipe visibility")
	// ErrPublicDisabled means the visibility is public, which is not
	// available until the public phase of #285.
	ErrPublicDisabled = errors.New("public recipes are disabled")
	// ErrInvalidField means one of the optional fields is invalid: the
	// description, the source link, the duration or one of the
	// classifications (course, diets, difficulty, seasons, cuisine).
	ErrInvalidField = errors.New("invalid recipe field")
	// ErrInvalidSteps means there are too many steps or one of them is
	// empty or too long.
	ErrInvalidSteps = errors.New("invalid recipe steps")
	// ErrInvalidIngredients means there are too many ingredients or one of
	// them is invalid.
	ErrInvalidIngredients = errors.New("invalid recipe ingredients")
)

// Visibility says who may read a recipe besides its author.
type Visibility string

const (
	// VisibilityPrivate: only the author.
	VisibilityPrivate Visibility = "private"
	// VisibilityHouseholds: everyone who shares a household with the author
	// right now (recipe_readable in migration 00014).
	VisibilityHouseholds Visibility = "households"
	// VisibilityPublic: every signed-in user. Rejected with
	// ErrPublicDisabled until the public phase.
	VisibilityPublic Visibility = "public"
)

// Relation says why a recipe is in a user's collection. A recipe can have
// several, such as saved and household.
type Relation string

const (
	// RelationMine: the user wrote it.
	RelationMine Relation = "mine"
	// RelationSaved: the user saved it.
	RelationSaved Relation = "saved"
	// RelationHousehold: its author shares a household with the user.
	RelationHousehold Relation = "household"
)

// Course is the course of the meal.
type Course string

const (
	CourseBreakfast Course = "breakfast"
	CourseStarter   Course = "starter"
	CourseSoup      Course = "soup"
	CourseSalad     Course = "salad"
	CourseMain      Course = "main"
	CourseSide      Course = "side"
	CourseDessert   Course = "dessert"
	CourseBaking    Course = "baking"
	CourseSnack     Course = "snack"
	CourseDrink     Course = "drink"
)

// Diet is a diet the recipe suits. A recipe has any number of them.
type Diet string

const (
	DietVegetarian  Diet = "vegetarian"
	DietVegan       Diet = "vegan"
	DietGlutenFree  Diet = "glutenFree"
	DietLactoseFree Diet = "lactoseFree"
)

// Difficulty is how hard the recipe is.
type Difficulty string

const (
	DifficultyEasy      Difficulty = "easy"
	DifficultyMedium    Difficulty = "medium"
	DifficultyElaborate Difficulty = "elaborate"
)

// Season is a season the recipe suits. No season means all year round.
type Season string

const (
	SeasonSpring Season = "spring"
	SeasonSummer Season = "summer"
	SeasonAutumn Season = "autumn"
	SeasonWinter Season = "winter"
)

// Cuisine is the cuisine of the recipe.
type Cuisine string

const (
	CuisineGerman        Cuisine = "german"
	CuisineItalian       Cuisine = "italian"
	CuisineMediterranean Cuisine = "mediterranean"
	CuisineMiddleEastern Cuisine = "middleEastern"
	CuisineIndian        Cuisine = "indian"
	CuisineAsian         Cuisine = "asian"
	CuisineMexican       Cuisine = "mexican"
)

// IngredientUnit is how an ingredient's quantity is measured: every
// item.Unit, plus units only recipes need.
type IngredientUnit string

const (
	IngredientUnitPiece      IngredientUnit = "piece"
	IngredientUnitGram       IngredientUnit = "g"
	IngredientUnitKilogram   IngredientUnit = "kg"
	IngredientUnitMilliliter IngredientUnit = "ml"
	IngredientUnitLiter      IngredientUnit = "l"
	IngredientUnitPack       IngredientUnit = "pack"
	IngredientUnitTeaspoon   IngredientUnit = "tsp"
	IngredientUnitTablespoon IngredientUnit = "tbsp"
	IngredientUnitPinch      IngredientUnit = "pinch"
	IngredientUnitBunch      IngredientUnit = "bunch"
	IngredientUnitCan        IngredientUnit = "can"
	IngredientUnitClove      IngredientUnit = "clove"
	IngredientUnitSlice      IngredientUnit = "slice"
)

// The value sets, each in one list. Valid looks a value up here, and the
// order of diets and seasons is the order they are stored in. A new value
// goes into the contract (api/openapi.yaml), the CHECK of a new migration
// and this list; a test compares the lists with the contract.
var (
	visibilities = []Visibility{VisibilityPrivate, VisibilityHouseholds, VisibilityPublic}
	relations    = []Relation{RelationMine, RelationSaved, RelationHousehold}
	courses      = []Course{
		CourseBreakfast, CourseStarter, CourseSoup, CourseSalad, CourseMain,
		CourseSide, CourseDessert, CourseBaking, CourseSnack, CourseDrink,
	}
	diets        = []Diet{DietVegetarian, DietVegan, DietGlutenFree, DietLactoseFree}
	difficulties = []Difficulty{DifficultyEasy, DifficultyMedium, DifficultyElaborate}
	seasons      = []Season{SeasonSpring, SeasonSummer, SeasonAutumn, SeasonWinter}
	cuisines     = []Cuisine{
		CuisineGerman, CuisineItalian, CuisineMediterranean, CuisineMiddleEastern,
		CuisineIndian, CuisineAsian, CuisineMexican,
	}
	ingredientUnits = []IngredientUnit{
		IngredientUnitPiece, IngredientUnitGram, IngredientUnitKilogram,
		IngredientUnitMilliliter, IngredientUnitLiter, IngredientUnitPack,
		IngredientUnitTeaspoon, IngredientUnitTablespoon, IngredientUnitPinch,
		IngredientUnitBunch, IngredientUnitCan, IngredientUnitClove, IngredientUnitSlice,
	}
)

// Valid reports whether v is one of the visibilities above.
func (v Visibility) Valid() bool { return slices.Contains(visibilities, v) }

// Valid reports whether r is one of the relations above.
func (r Relation) Valid() bool { return slices.Contains(relations, r) }

// Valid reports whether c is one of the courses above.
func (c Course) Valid() bool { return slices.Contains(courses, c) }

// Valid reports whether d is one of the diets above.
func (d Diet) Valid() bool { return slices.Contains(diets, d) }

// Valid reports whether d is one of the difficulties above.
func (d Difficulty) Valid() bool { return slices.Contains(difficulties, d) }

// Valid reports whether s is one of the seasons above.
func (s Season) Valid() bool { return slices.Contains(seasons, s) }

// Valid reports whether c is one of the cuisines above.
func (c Cuisine) Valid() bool { return slices.Contains(cuisines, c) }

// Valid reports whether u is one of the units above.
func (u IngredientUnit) Valid() bool { return slices.Contains(ingredientUnits, u) }

// Content is everything the author edits, sent as a whole on create and
// replace. Optional fields are nil (or empty) if not given.
type Content struct {
	Title      string
	Servings   int
	Visibility Visibility
	// Description and SourceURL are nil if not given; blank counts as not
	// given.
	Description *string
	SourceURL   *string
	// DurationMinutes is preparation and cooking together.
	DurationMinutes *int
	Course          *Course
	Difficulty      *Difficulty
	Cuisine         *Cuisine
	// Diets and Seasons are sets: after validation each value occurs once,
	// in the order of the value set. No season means all year round.
	Diets       []Diet
	Seasons     []Season
	Ingredients []Ingredient
	Steps       []string
}

// Ingredient is one line of the ingredient list.
type Ingredient struct {
	Name string
	// Quantity, Unit, Note and Section are nil if not given. A unit needs a
	// quantity.
	Quantity *float64
	Unit     *IngredientUnit
	Note     *string
	// Optional marks an ingredient "if you like".
	Optional bool
	// Section is a heading such as "For the dough"; neighbours with the same
	// heading form a group.
	Section *string
	// Step is the step that needs the ingredient, a 1-based index into
	// Content.Steps; nil if not given.
	Step *int
}

// Author is the author of a recipe as readers see them.
type Author struct {
	ID uuid.UUID
	// DisplayName is the author's current display name (ADR 0015).
	DisplayName string
	// AvatarURL is nil if the author has no avatar.
	AvatarURL *string
}

// Origin is the recipe a copy was made from.
type Origin struct {
	RecipeID uuid.UUID
	// AuthorName is the current display name of the original's author.
	AuthorName string
}

// Image is the image of a recipe and which part of it is shown (ADR 0018).
// The files lie outside the database and are fetched on their own.
type Image struct {
	// ID is picked by the client and unique only within the recipe.
	ID uuid.UUID
	// Width and Height are the size of the large file in pixels.
	Width  int
	Height int
	// FocusX and FocusY (0 to 1) are the point to keep in view, Zoom (1 to
	// 4) how far the picture is enlarged.
	FocusX float64
	FocusY float64
	Zoom   float64
}

// Recipe is a stored recipe as one reader sees it.
type Recipe struct {
	ID     uuid.UUID
	Author Author
	// Content is embedded: its fields are fields of Recipe, so r.Title works.
	Content
	// Locale is the language of the text, taken from the author's profile
	// on create.
	Locale string
	// Saved says whether the reader saved the recipe.
	Saved bool
	// CopiedFrom is nil if the recipe is no copy, or if the original is
	// deleted or not readable for the reader.
	CopiedFrom *Origin
	CreatedAt  time.Time
	UpdatedAt  time.Time
	// ServerSeq is new on every save; a replace names the one it started
	// from, so an outdated edit is noticed.
	ServerSeq int64
	// Image is nil if the recipe has none.
	Image *Image
	// ImageSeq is new on every change of the image, removing it included; 0
	// if the recipe never had one. Such a change leaves ServerSeq and
	// UpdatedAt as they are.
	ImageSeq int64
}

// Summary is one entry of a user's collection: what a card, the search,
// the sorting and the filters need, without the ingredient details and the
// steps. It has no CopiedFrom: whether the original is readable is decided
// when the whole recipe is read.
type Summary struct {
	ID uuid.UUID
	// ServerSeq is the one of the whole recipe; a different value means
	// the client's copy of the recipe is outdated.
	ServerSeq int64
	// Relations says why the recipe is in the collection, in the order of
	// the value set; never empty.
	Relations       []Relation
	Author          Author
	Visibility      Visibility
	Title           string
	Servings        int
	DurationMinutes *int
	Course          *Course
	Difficulty      *Difficulty
	Cuisine         *Cuisine
	Diets           []Diet
	Seasons         []Season
	// IngredientNames are the names of the ingredients in order.
	IngredientNames []string
	// Saved says whether the user saved the recipe.
	Saved bool
	// SavedAt is when the user saved the recipe; nil while Saved is false.
	SavedAt   *time.Time
	CreatedAt time.Time
	UpdatedAt time.Time
	// Image and ImageSeq are the ones of the whole recipe, so a client sees
	// a new image here without loading the recipe again.
	Image    *Image
	ImageSeq int64
}

// NewRecipe is what a client sends to create a recipe.
type NewRecipe struct {
	// ID is chosen by the client (a UUIDv7), so a repeated create finds the
	// first one. The zero UUID means the server picks one.
	ID uuid.UUID
	// CopiedFromID is the recipe this one is a copy of; the zero UUID means
	// no copy. The client sends the content itself. The link is only stored
	// if the author may read the original and did not write it; otherwise
	// the recipe is stored without one (no error, the contract of
	// createRecipe).
	CopiedFromID uuid.UUID
	// CopyImage asks for a copy of the original's image; nil for none.
	CopyImage *CopyImage
	Content   Content
}

// CopyImage says which image a copy of a recipe takes along.
type CopyImage struct {
	// ID is the ID of the new image, picked by the client like
	// NewImage.ID.
	ID uuid.UUID
	// OriginalID is the image the user saw. If the original has another one
	// by now, nothing is copied.
	OriginalID uuid.UUID
	Crop       Crop
}

// Repository stores recipes. Like group.Repository it lives here, at the
// consumer, so the service can be tested with a fake. The read rule lives in
// SQL (recipe_readable), so only the queries decide who may read.
type Repository interface {
	// InTx runs fn with a repository whose methods all share one database
	// transaction. If fn returns an error, nothing fn did is stored.
	InTx(ctx context.Context, fn func(tx Repository) error) error

	// CountByAuthor returns how many recipes the user wrote.
	CountByAuthor(ctx context.Context, author uuid.UUID) (int, error)
	// Insert stores a new recipe without its ingredients; the language
	// comes from the author's profile. copiedFrom is the original of a copy
	// (the zero UUID for none); it is stored only if author may read it and
	// did not write it. It returns ErrIDTaken if a recipe with this ID
	// exists, whoever wrote it, and errOriginalGone if the original was
	// deleted while the insert ran (the transaction is then aborted).
	Insert(ctx context.Context, id, author, copiedFrom uuid.UUID, c Content) error
	// AuthorOf returns who wrote the recipe, without the read rule, or
	// ErrNotFound. Only for telling a repeated create from a taken ID and a
	// deleted recipe from an outdated one.
	AuthorOf(ctx context.Context, id uuid.UUID) (uuid.UUID, error)
	// ReadableAuthorOf returns who wrote the recipe, or ErrNotFound if it
	// does not exist or viewer may not read it.
	ReadableAuthorOf(ctx context.Context, viewer, id uuid.UUID) (uuid.UUID, error)
	// GetReadable returns the recipe with its ingredients as viewer sees
	// it, or ErrNotFound if it does not exist or viewer may not read it.
	GetReadable(ctx context.Context, viewer, id uuid.UUID) (Recipe, error)
	// GetManyReadable returns the recipes with these IDs and their
	// ingredients as viewer sees them, ordered by ID. IDs that do not exist
	// or that viewer may not read are left out. The result is never nil.
	GetManyReadable(ctx context.Context, viewer uuid.UUID, ids []uuid.UUID) ([]Recipe, error)
	// Collection returns viewer's collection, newest first: their own
	// recipes, the recipes of their household mates and the ones they
	// saved, each once and only if viewer may read it. Never nil.
	Collection(ctx context.Context, viewer uuid.UUID) ([]Summary, error)
	// UpdateIfCurrent replaces the content without the ingredients and
	// draws a new ServerSeq, but only if author wrote the recipe and its
	// ServerSeq is still baseSeq. false means nothing changed.
	UpdateIfCurrent(ctx context.Context, id, author uuid.UUID, baseSeq int64, c Content) (bool, error)
	// InsertImageCopy gives a recipe that was just inserted its own copy of
	// the image of original. false means nothing was stored: author may not
	// read the original (any more), or its image has other files by now.
	InsertImageCopy(ctx context.Context, id, author, original uuid.UUID, img CopyImage, files CopiedFiles) (bool, error)
	// ReplaceIngredients replaces all ingredients of the recipe.
	ReplaceIngredients(ctx context.Context, id uuid.UUID, ingredients []Ingredient) error
	// Delete removes the recipe if author wrote it. false means no such
	// recipe of this author.
	Delete(ctx context.Context, id, author uuid.UUID) (bool, error)

	// AddSave saves the recipe for user. false means it was saved already.
	// It returns ErrNotFound if the recipe does not exist (any more). It
	// does not apply the read rule: check that first.
	AddSave(ctx context.Context, user, id uuid.UUID) (bool, error)
	// CountReadableSaves returns how many of the user's saved recipes the
	// user may read now.
	CountReadableSaves(ctx context.Context, user uuid.UUID) (int, error)
	// RemoveSave removes the user's save of the recipe, if there is one.
	RemoveSave(ctx context.Context, user, id uuid.UUID) error
}
