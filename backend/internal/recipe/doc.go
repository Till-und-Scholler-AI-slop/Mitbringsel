// Package recipe holds the recipes of #285: recipes belong to their author
// and are shared with households through their visibility, not stored in
// one. The schema and the read rule live in migration 00014. recipe.go holds
// the model and the fixed value sets, validate.go checks and cleans what an
// author sends; the service and the repository follow in later steps.
package recipe
