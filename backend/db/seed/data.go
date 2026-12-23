package seed

import (
	"image/color"

	"github.com/google/uuid"

	"tuolino/internal/group"
	"tuolino/internal/item"
	"tuolino/internal/list"
	"tuolino/internal/recipe"
)

// The seed data is mixed German and English on purpose, with umlauts, long
// names and a few limits pushed to the edge, so layout and encoding problems
// show up early (docs/testing.md).

// Emails of the seed users. Group and item specs refer to users by email.
const (
	emailAnna  = "anna@example.com"
	emailBen   = "ben@example.com"
	emailChloe = "chloe@example.com"
)

type userSpec struct {
	Email string
	Name  string
}

// memberSpec is a member who joins through an invite link. Role is
// group.RoleMember or group.RoleAdmin; the owner is the group's Owner.
type memberSpec struct {
	Email string
	Role  group.Role
}

// itemSpec describes one item. The zero value of Quantity, Unit and Note
// means "not set", which is why Quantity 0 never occurs: the service
// requires a quantity above 0.
type itemSpec struct {
	Name     string
	Quantity float64
	Unit     item.Unit
	Note     string
	// CheckedBy is the email of the member who checks the item off, empty
	// for an open item.
	CheckedBy string
}

type listSpec struct {
	Name string
	// Icon is empty for the default, so the seed covers that path, too.
	Icon     list.Icon
	Archived bool
	Items    []itemSpec
}

type groupSpec struct {
	Name    string
	Owner   string
	Members []memberSpec
	Lists   []listSpec
}

var userSpecs = []userSpec{
	{Email: emailAnna, Name: "Anna Schäfer"},
	{Email: emailBen, Name: "Benedikt „Ben“ Müller-Lüdenscheidt"},
	{Email: emailChloe, Name: "Chloé O'Brien"},
}

var groupSpecs = []groupSpec{
	{
		Name:  "WG Kaiserstraße 12",
		Owner: emailAnna,
		Members: []memberSpec{
			{Email: emailBen, Role: group.RoleMember},
		},
		Lists: []listSpec{
			{Name: "Supermarkt", Icon: list.IconSupermarket, Items: supermarktItems},
			{Name: "Drogerie & Haushalt", Icon: list.IconDrugstore, Items: drogerieItems},
			{Name: "Grillparty Sommer", Icon: list.IconButcher, Archived: true, Items: grillpartyItems},
		},
	},
	{
		Name:  "Familie Müller-Lüdenscheidt",
		Owner: emailBen,
		Members: []memberSpec{
			{Email: emailChloe, Role: group.RoleAdmin},
			{Email: emailAnna, Role: group.RoleMember},
		},
		Lists: []listSpec{
			{Name: "Wocheneinkauf", Items: wocheneinkaufItems},
			{Name: "Baumarkt / hardware store fürs Gartenhaus", Icon: list.IconHardware, Items: baumarktItems},
		},
	},
}

// 14 items.
var supermarktItems = []itemSpec{
	{Name: "Hafermilch", Quantity: 2, Unit: item.UnitLiter, Note: "ohne Zucker", CheckedBy: emailBen},
	{Name: "Vollkornbrot", Quantity: 1, Unit: item.UnitPiece, Note: "geschnitten"},
	{Name: "Bio-Äpfel", Quantity: 1.5, Unit: item.UnitKilogram, Note: "Boskoop, wenn es sie gibt", CheckedBy: emailAnna},
	{Name: "Spaghetti", Quantity: 500, Unit: item.UnitGram},
	{Name: "Passierte Tomaten", Quantity: 2, Unit: item.UnitPack},
	{Name: "Eier", Quantity: 10, Unit: item.UnitPiece, Note: "Freiland, Größe M"},
	{Name: "Butter", Quantity: 250, Unit: item.UnitGram, CheckedBy: emailBen},
	{Name: "Olivenöl", Note: "extra vergine, das aus dem Angebot"},
	{Name: "Gouda, mittelalt", Quantity: 0.5, Unit: item.UnitKilogram},
	{Name: "Joghurt", Quantity: 6, Unit: item.UnitPiece},
	{Name: "Gummibärchen"},
	{Name: "Basilikum", Quantity: 1, Unit: item.UnitPack, Note: "im Topf, nicht geschnitten"},
	{Name: "Mineralwasser still", Quantity: 6, Unit: item.UnitPiece, Note: "Kasten nur, wenn das Auto da ist"},
	// 97 characters: close to item.MaxNameLength, with ß, umlauts and an emoji.
	{Name: "Äußerst gründlich gewaschene Süßkartoffeln, bitte nur die kleinen, süßen Bio-Sorten aus Spanien 🍠", Quantity: 1, Unit: item.UnitKilogram},
}

// 8 items.
var drogerieItems = []itemSpec{
	{Name: "Spülmittel", Quantity: 500, Unit: item.UnitMilliliter, CheckedBy: emailBen},
	{Name: "Toilettenpapier", Quantity: 2, Unit: item.UnitPack, Note: "4-lagig"},
	{Name: "Zahnpasta", Quantity: 1, Unit: item.UnitPiece, Note: "mit Fluorid"},
	{Name: "Müllbeutel 35 l", Quantity: 1, Unit: item.UnitPack, CheckedBy: emailAnna},
	{Name: "Waschmittel"},
	{Name: "Glühbirnen E27", Quantity: 3},
	{Name: "Schwämme", Quantity: 4, Unit: item.UnitPiece},
	{Name: "Handseife, Nachfüllbeutel", Quantity: 0.5, Unit: item.UnitLiter, Note: "Lavendel, nicht Zitrone"},
}

// 12 items.
var wocheneinkaufItems = []itemSpec{
	{Name: "Vollmilch", Quantity: 3, Unit: item.UnitLiter, CheckedBy: emailChloe},
	{Name: "Bananen", Quantity: 1, Unit: item.UnitKilogram, Note: "noch ein bisschen grün"},
	{Name: "Kartoffeln, festkochend", Quantity: 2.5, Unit: item.UnitKilogram},
	{Name: "Hähnchenbrust", Quantity: 600, Unit: item.UnitGram, CheckedBy: emailAnna},
	{Name: "Pasta sauce (basil or arrabbiata)", Quantity: 2, Unit: item.UnitPiece},
	{Name: "Karotten", Quantity: 1, Unit: item.UnitKilogram},
	{Name: "Sahne", Quantity: 0.5, Unit: item.UnitLiter, CheckedBy: emailBen},
	{Name: "Frühstücksflocken"},
	{Name: "Zitronen", Quantity: 3},
	{Name: "Orangensaft", Quantity: 1, Unit: item.UnitLiter, Note: "Direktsaft, ohne Fruchtfleisch"},
	// 307 characters: a note close to what people paste in, below item.MaxNoteLength.
	{
		Name:     "Hokkaido-Kürbis (klein)",
		Quantity: 2,
		Unit:     item.UnitPiece,
		Note: "Bitte vorher fragen, ob es die Sorte auch lose gibt: Letztes Mal war nur die große Packung da, " +
			"und die ist viel zu groß für uns. Wenn nicht, lieber die kleine Variante nehmen, auch wenn sie pro " +
			"Kilo teurer ist. Falls gar nichts passt, einfach weglassen – we can order it online next week " +
			"instead, no stress!",
	},
	{Name: "Brötchen", Quantity: 8, Unit: item.UnitPiece, CheckedBy: emailChloe},
}

// 6 items.
var baumarktItems = []itemSpec{
	{Name: "Schrauben 4 × 40 mm", Quantity: 1, Unit: item.UnitPack, Note: "Edelstahl, Torx", CheckedBy: emailAnna},
	{Name: "Wetterschutzfarbe, anthrazit", Quantity: 2.5, Unit: item.UnitLiter},
	{Name: "Pinsel", Quantity: 2, Unit: item.UnitPiece, Note: "breit und schmal"},
	{Name: "Dachpappe"},
	{Name: "Dübel 8 mm", Quantity: 20, Unit: item.UnitPiece},
	{Name: "Extension cord, 10 m", Quantity: 1, Unit: item.UnitPiece, Note: "für draußen, IP44"},
}

// 4 items, on the archived list.
var grillpartyItems = []itemSpec{
	{Name: "Grillkohle", Quantity: 5, Unit: item.UnitKilogram, CheckedBy: emailBen},
	{Name: "Bratwürste", Quantity: 20, Unit: item.UnitPiece, CheckedBy: emailAnna},
	{Name: "Halloumi", Quantity: 400, Unit: item.UnitGram, CheckedBy: emailAnna},
	{Name: "Eis am Stiel", Note: "Hauptsache nicht Vanille"},
}

// recipeShakshuka is Chloé's household recipe that Anna saved.
var recipeShakshuka = uuid.MustParse("0194a3c0-0000-7000-8000-00000000c001")

// recipeKartoffelsalat is Ben's household recipe that Anna saved after
// Shakshuka.
var recipeKartoffelsalat = uuid.MustParse("0194a3c0-0000-7000-8000-00000000b001")

// recipeSpec describes one recipe. The ID is fixed, so Run can find the
// recipe of an earlier run and replace it; the collection that could list a
// user's recipes only comes with a later step of #285.
type recipeSpec struct {
	ID      uuid.UUID
	Author  string
	Content recipe.Content
	// Image is nil for a recipe without one.
	Image *imageSpec
}

// ptr returns a pointer to a copy of v, for the optional fields of a
// recipe.
func ptr[T any](v T) *T { return &v }

// The recipes mix what the editor and the views have to handle: private
// and household recipes, with and without duration and classification,
// sections and ingredients tied to a step, a recipe without ingredients,
// a title at the limit and Chloé's recipes in English. Anna's and
// Chloé's household recipes are readable by everyone, because all three
// share "Familie Müller-Lüdenscheidt". Three have a picture: landscape,
// portrait with a crop off the centre, and square.
var recipeSpecs = []recipeSpec{
	{
		ID:     uuid.MustParse("0194a3c0-0000-7000-8000-00000000a001"),
		Author: emailAnna,
		Content: recipe.Content{
			Title:           "Spaghetti mit Tomatensoße",
			Servings:        4,
			Visibility:      recipe.VisibilityHouseholds,
			Description:     ptr("Der Klassiker für einen langen Tag: in einer halben Stunde fertig."),
			DurationMinutes: ptr(30),
			Course:          ptr(recipe.CourseMain),
			Difficulty:      ptr(recipe.DifficultyEasy),
			Cuisine:         ptr(recipe.CuisineItalian),
			// The service adds vegetarian.
			Diets: []recipe.Diet{recipe.DietVegan},
			Ingredients: []recipe.Ingredient{
				{Name: "Spaghetti", Quantity: ptr(500.0), Unit: ptr(recipe.IngredientUnitGram), Step: ptr(1)},
				{Name: "Passierte Tomaten", Quantity: ptr(1.0), Unit: ptr(recipe.IngredientUnitCan), Step: ptr(2)},
				{Name: "Knoblauch", Quantity: ptr(2.0), Unit: ptr(recipe.IngredientUnitClove), Note: ptr("fein gehackt"), Step: ptr(2)},
				{Name: "Olivenöl", Quantity: ptr(2.0), Unit: ptr(recipe.IngredientUnitTablespoon), Step: ptr(2)},
				{Name: "Salz", Quantity: ptr(1.0), Unit: ptr(recipe.IngredientUnitPinch)},
				{Name: "Basilikum", Quantity: ptr(1.0), Unit: ptr(recipe.IngredientUnitBunch), Optional: true, Step: ptr(3)},
			},
			Steps: []string{
				"Die Spaghetti in reichlich Salzwasser bissfest kochen.",
				"Knoblauch im Olivenöl andünsten, die Tomaten dazugeben und zehn Minuten köcheln lassen.",
				"Alles mischen und mit Basilikum servieren.",
			},
		},
		Image: &imageSpec{
			Width: 1600, Height: 1067,
			Table: color.RGBA{R: 92, G: 134, B: 120, A: 255}, Food: color.RGBA{R: 196, G: 62, B: 40, A: 255},
			Crop: recipe.Crop{FocusX: 0.5, FocusY: 0.5, Zoom: 1},
		},
	},
	{
		ID:     uuid.MustParse("0194a3c0-0000-7000-8000-00000000a002"),
		Author: emailAnna,
		Content: recipe.Content{
			Title:           "Omas Apfelkuchen",
			Servings:        12,
			Visibility:      recipe.VisibilityPrivate,
			Description:     ptr("Nur für mich, bis ich das Rezept wirklich kann."),
			DurationMinutes: ptr(90),
			Course:          ptr(recipe.CourseBaking),
			Difficulty:      ptr(recipe.DifficultyMedium),
			Cuisine:         ptr(recipe.CuisineGerman),
			Diets:           []recipe.Diet{recipe.DietVegetarian},
			Seasons:         []recipe.Season{recipe.SeasonAutumn},
			// Two sections; every ingredient says which step needs it.
			Ingredients: []recipe.Ingredient{
				{Name: "Mehl", Quantity: ptr(300.0), Unit: ptr(recipe.IngredientUnitGram), Section: ptr("Für den Teig"), Step: ptr(1)},
				{Name: "Butter", Quantity: ptr(200.0), Unit: ptr(recipe.IngredientUnitGram), Note: ptr("kalt"), Section: ptr("Für den Teig"), Step: ptr(1)},
				{Name: "Zucker", Quantity: ptr(100.0), Unit: ptr(recipe.IngredientUnitGram), Section: ptr("Für den Teig"), Step: ptr(1)},
				{Name: "Eier", Quantity: ptr(1.0), Unit: ptr(recipe.IngredientUnitPiece), Section: ptr("Für den Teig"), Step: ptr(1)},
				{Name: "Äpfel", Quantity: ptr(1.0), Unit: ptr(recipe.IngredientUnitKilogram), Note: ptr("säuerlich, z. B. Boskoop"), Section: ptr("Für den Belag"), Step: ptr(2)},
				{Name: "Zimt", Quantity: ptr(1.0), Unit: ptr(recipe.IngredientUnitTeaspoon), Section: ptr("Für den Belag"), Step: ptr(2)},
				{Name: "Mandelblättchen", Quantity: ptr(50.0), Unit: ptr(recipe.IngredientUnitGram), Optional: true, Section: ptr("Für den Belag"), Step: ptr(3)},
			},
			Steps: []string{
				"Mehl, Butter, Zucker und Ei zu einem Mürbeteig verkneten und 30 Minuten kühlen.",
				"Äpfel schälen, in Spalten schneiden und mit Zimt mischen.",
				"Teig in die Form drücken, mit Äpfeln belegen, Mandeln darüber streuen und bei 180 °C 45 Minuten backen.",
			},
		},
		Image: &imageSpec{
			Width: 1200, Height: 1200,
			Table: color.RGBA{R: 158, G: 112, B: 78, A: 255}, Food: color.RGBA{R: 214, G: 164, B: 84, A: 255},
			Crop: recipe.Crop{FocusX: 0.5, FocusY: 0.5, Zoom: 1},
		},
	},
	{
		ID:     recipeKartoffelsalat,
		Author: emailBen,
		Content: recipe.Content{
			// 100 characters: exactly recipe.MaxTitleLength, with umlauts,
			// a dash and an emoji.
			Title:      "Benedikts legendärer Kartoffelsalat nach Omas Rezept aus dem Sauerland – mit Brühe, Gurke & Geduld 🥔",
			Servings:   6,
			Visibility: recipe.VisibilityHouseholds,
			// No duration and no classification.
			Ingredients: []recipe.Ingredient{
				{Name: "Kartoffeln, festkochend", Quantity: ptr(1.5), Unit: ptr(recipe.IngredientUnitKilogram)},
				{Name: "Gemüsebrühe", Quantity: ptr(250.0), Unit: ptr(recipe.IngredientUnitMilliliter), Note: ptr("heiß")},
				{Name: "Gewürzgurken", Quantity: ptr(1.0), Unit: ptr(recipe.IngredientUnitPack)},
				{Name: "Zwiebel", Quantity: ptr(1.0), Unit: ptr(recipe.IngredientUnitPiece)},
				{Name: "Essig"},
				{Name: "Schnittlauch", Optional: true},
			},
			Steps: []string{
				"Kartoffeln kochen, pellen und noch warm in Scheiben schneiden.",
				"Mit Brühe, Essig, Zwiebel und Gurken mischen und mindestens zwei Stunden ziehen lassen.",
			},
		},
	},
	{
		ID:     uuid.MustParse("0194a3c0-0000-7000-8000-00000000b002"),
		Author: emailBen,
		Content: recipe.Content{
			Title:      "Pfannkuchen (Zutaten schreibe ich noch auf)",
			Servings:   2,
			Visibility: recipe.VisibilityPrivate,
			// No ingredients yet: allowed (recipe.MinIngredients).
			Steps: []string{"Teig rühren, 20 Minuten quellen lassen und dünn ausbacken."},
		},
	},
	{
		ID:     recipeShakshuka,
		Author: emailChloe,
		Content: recipe.Content{
			Title:           "Shakshuka",
			Servings:        2,
			Visibility:      recipe.VisibilityHouseholds,
			Description:     ptr("Eggs poached in a spicy tomato sauce. Serve with bread."),
			SourceURL:       ptr("https://example.com/recipes/shakshuka"),
			DurationMinutes: ptr(25),
			Course:          ptr(recipe.CourseBreakfast),
			Difficulty:      ptr(recipe.DifficultyEasy),
			Cuisine:         ptr(recipe.CuisineMiddleEastern),
			Diets:           []recipe.Diet{recipe.DietVegetarian, recipe.DietGlutenFree},
			Ingredients: []recipe.Ingredient{
				{Name: "Chopped tomatoes", Quantity: ptr(1.0), Unit: ptr(recipe.IngredientUnitCan)},
				{Name: "Red pepper", Quantity: ptr(1.0), Unit: ptr(recipe.IngredientUnitPiece)},
				{Name: "Eggs", Quantity: ptr(4.0), Unit: ptr(recipe.IngredientUnitPiece)},
				{Name: "Cumin", Quantity: ptr(1.0), Unit: ptr(recipe.IngredientUnitTeaspoon)},
				{Name: "Feta", Quantity: ptr(100.0), Unit: ptr(recipe.IngredientUnitGram), Optional: true, Note: ptr("crumbled")},
			},
			Steps: []string{
				"Fry the pepper with the cumin, add the tomatoes and simmer for ten minutes.",
				"Make four hollows, crack the eggs into them and cook covered until the whites are set.",
			},
		},
		Image: &imageSpec{
			Width: 1067, Height: 1600,
			Table: color.RGBA{R: 70, G: 98, B: 148, A: 255}, Food: color.RGBA{R: 222, G: 120, B: 36, A: 255},
			Crop: recipe.Crop{FocusX: 0.4, FocusY: 0.6, Zoom: 1.5},
		},
	},
	{
		ID:     uuid.MustParse("0194a3c0-0000-7000-8000-00000000c002"),
		Author: emailChloe,
		Content: recipe.Content{
			Title:      "Overnight oats",
			Servings:   1,
			Visibility: recipe.VisibilityPrivate,
			Course:     ptr(recipe.CourseBreakfast),
			Diets:      []recipe.Diet{recipe.DietVegan, recipe.DietLactoseFree},
			Seasons:    []recipe.Season{recipe.SeasonSpring, recipe.SeasonSummer},
			Ingredients: []recipe.Ingredient{
				{Name: "Rolled oats", Quantity: ptr(50.0), Unit: ptr(recipe.IngredientUnitGram)},
				{Name: "Oat milk", Quantity: ptr(0.15), Unit: ptr(recipe.IngredientUnitLiter)},
				{Name: "Banana", Quantity: ptr(5.0), Unit: ptr(recipe.IngredientUnitSlice), Note: ptr("or a handful of berries")},
			},
			Steps: []string{"Mix everything in a jar and leave it in the fridge overnight."},
		},
	},
}

// saveSpec is a recipe a seed user saved: one of recipeSpecs, by another
// author, that the user may read.
type saveSpec struct {
	User   string
	Recipe uuid.UUID
}

// saveSpecs give the area "Gemerkt" (#285) two recipes, so its sort "last
// saved" has something to order: all three share "Familie
// Müller-Lüdenscheidt", so Anna reads Chloé's and Ben's household recipes.
// Saved in this order, so Kartoffelsalat is the last saved.
var saveSpecs = []saveSpec{
	{User: emailAnna, Recipe: recipeShakshuka},
	{User: emailAnna, Recipe: recipeKartoffelsalat},
}
