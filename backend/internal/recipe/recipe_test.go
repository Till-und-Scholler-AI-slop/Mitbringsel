package recipe

import (
	"slices"
	"testing"

	"tuolino/internal/httpapi/apigen"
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
