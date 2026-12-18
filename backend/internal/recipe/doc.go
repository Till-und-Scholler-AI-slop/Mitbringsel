// Package recipe holds the recipes of #285: recipes belong to their author
// and are shared with households through their visibility, not stored in
// one. The schema and the read rule live in migration 00014. recipe.go holds
// the model, the fixed value sets and the Repository interface, validate.go
// checks and cleans what an author sends, service.go holds the rules of
// create, get, replace and delete, and recipe_repo.go stores recipes in
// PostgreSQL. Collection, saves and copies follow in a later step.
package recipe
