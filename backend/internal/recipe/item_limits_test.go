package recipe_test

import (
	"testing"

	"tuolino/internal/item"
	"tuolino/internal/recipe"
)

// Every ingredient must be able to go onto a shopping list as it is, so
// its limits and units are those of an item (or more units). In package
// recipe_test, because item imports recipe: a test inside package recipe that
// imports item would be an import cycle.
func TestIngredientFitsAnItem(t *testing.T) {
	if recipe.MaxIngredientNameLength != item.MaxNameLength {
		t.Errorf("MaxIngredientNameLength = %d, item.MaxNameLength = %d", recipe.MaxIngredientNameLength, item.MaxNameLength)
	}
	if recipe.MaxQuantity != item.MaxQuantity {
		t.Errorf("MaxQuantity = %d, item.MaxQuantity = %d", recipe.MaxQuantity, item.MaxQuantity)
	}
	for _, u := range []item.Unit{item.UnitPiece, item.UnitGram, item.UnitKilogram, item.UnitMilliliter, item.UnitLiter, item.UnitPack} {
		if !recipe.IngredientUnit(u).Valid() {
			t.Errorf("item unit %q is no ingredient unit", u)
		}
	}
}
