package recipe

import (
	"slices"
	"testing"

	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/item"
)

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
		want := slices.Clone(ContractEnum(t, schema))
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
	checkValueSet[Relation, apigen.RecipeRelation](t, "RecipeRelation", relations)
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
