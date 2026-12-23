// Package recipe holds the recipes of #285: recipes belong to their author
// and are shared with households through their visibility, not stored in
// one. The schema and the read rule live in migration 00014. recipe.go holds
// the model, the fixed value sets and the Repository interface, validate.go
// checks and cleans what an author sends, service.go holds the rules of
// create, get, replace and delete, and recipe_repo.go stores recipes in
// PostgreSQL. The images of recipes (ADR 0018) have a service of their own in
// image.go: image_check.go decides which files are accepted, image_space.go
// whether the disk has room for them, image_dir.go keeps them in a folder,
// image_repo.go stores the rest.
package recipe
