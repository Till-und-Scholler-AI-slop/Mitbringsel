package recipe

import (
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/item"
)

// contractEnum returns the values of the enum schema name in
// api/openapi.yaml. It reads the file as text, which is enough for the
// one-line form "enum: [a, b]" the recipe enums use, and needs no YAML
// library.
func contractEnum(t *testing.T, name string) []string {
	t.Helper()
	data, err := os.ReadFile("../../../api/openapi.yaml")
	if err != nil {
		t.Fatalf("read contract: %v", err)
	}
	// The schema starts at "    Name:" (4 spaces, under components.schemas)
	// and its enum is the first "enum: [...]" before the next schema.
	re := regexp.MustCompile(`(?m)^    ` + name + `:\n(?:     .*\n)*?\s+enum: \[(.*)\]$`)
	m := re.FindSubmatch(data)
	if m == nil {
		t.Fatalf("no one-line enum for schema %s in the contract", name)
	}
	values := strings.Split(string(m[1]), ",")
	for i, v := range values {
		values[i] = strings.TrimSpace(v)
	}
	return values
}

// contractValue is a value of an enum the contract generates (apigen).
type contractValue interface {
	~string
	Valid() bool
}

// checkValueSet compares one Go value set with its enum in the contract:
// both name the same values, and the generated type accepts each of ours.
func checkValueSet[T ~string, A contractValue](t *testing.T, schema string, ours []T) {
	t.Run(schema, func(t *testing.T) {
		got := make([]string, len(ours))
		for i, v := range ours {
			got[i] = string(v)
			if !A(v).Valid() {
				t.Errorf("%q is not valid in apigen.%s", v, schema)
			}
		}
		want := contractEnum(t, schema)
		slices.Sort(got)
		slices.Sort(want)
		if !slices.Equal(got, want) {
			t.Errorf("Go values %v, contract values %v", got, want)
		}
	})
}

// TestValueSetsMatchContract keeps the value sets of this package equal to
// the enums of api/openapi.yaml. TestRecipeContractValues in schema_test.go
// checks the contract against the CHECKs of the database.
func TestValueSetsMatchContract(t *testing.T) {
	checkValueSet[Visibility, apigen.RecipeVisibility](t, "RecipeVisibility", visibilities)
	checkValueSet[Course, apigen.RecipeCourse](t, "RecipeCourse", courses)
	checkValueSet[Diet, apigen.RecipeDiet](t, "RecipeDiet", diets)
	checkValueSet[Difficulty, apigen.RecipeDifficulty](t, "RecipeDifficulty", difficulties)
	checkValueSet[Season, apigen.RecipeSeason](t, "RecipeSeason", seasons)
	checkValueSet[Cuisine, apigen.RecipeCuisine](t, "RecipeCuisine", cuisines)
	checkValueSet[IngredientUnit, apigen.IngredientUnit](t, "IngredientUnit", ingredientUnits)
}

// Every ingredient must be able to go onto a shopping list as it is, so
// its limits and units are those of an item (or more units).
func TestIngredientFitsAnItem(t *testing.T) {
	if MaxIngredientNameLength != item.MaxNameLength {
		t.Errorf("MaxIngredientNameLength = %d, item.MaxNameLength = %d", MaxIngredientNameLength, item.MaxNameLength)
	}
	if MaxQuantity != item.MaxQuantity {
		t.Errorf("MaxQuantity = %d, item.MaxQuantity = %d", MaxQuantity, item.MaxQuantity)
	}
	for _, u := range []item.Unit{item.UnitPiece, item.UnitGram, item.UnitKilogram, item.UnitMilliliter, item.UnitLiter, item.UnitPack} {
		if !IngredientUnit(u).Valid() {
			t.Errorf("item unit %q is no ingredient unit", u)
		}
	}
}
