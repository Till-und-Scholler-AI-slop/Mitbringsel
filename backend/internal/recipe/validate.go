package recipe

import (
	"errors"
	"fmt"
	"math"
	"net/url"
	"slices"
	"strings"
	"unicode/utf8"
)

// normalizeContent checks a recipe as the author sent it and returns it
// cleaned up: text trimmed, blank optional text as nil, the sets of diets
// and seasons without duplicates and in a fixed order, and never a nil
// slice (pgx would store nil as NULL, which the NOT NULL columns refuse).
// The checks run in a fixed order and the first problem wins, so the error
// code does not depend on chance. The input is not changed.
func normalizeContent(in Content) (Content, error) {
	var out Content
	var err error

	if out.Title, err = requiredText(in.Title, MaxTitleLength); err != nil {
		return Content{}, fmt.Errorf("%w: %v", ErrInvalidTitle, err)
	}
	if in.Servings < MinServings || in.Servings > MaxServings {
		return Content{}, fmt.Errorf("%w: %d is outside %d to %d", ErrInvalidServings, in.Servings, MinServings, MaxServings)
	}
	out.Servings = in.Servings
	if out.Visibility, err = checkVisibility(in.Visibility); err != nil {
		return Content{}, err
	}
	if out.Description, err = optionalText(in.Description, MaxDescriptionLength); err != nil {
		return Content{}, fmt.Errorf("%w: description: %v", ErrInvalidField, err)
	}
	if out.SourceURL, err = checkSourceURL(in.SourceURL); err != nil {
		return Content{}, fmt.Errorf("%w: source link: %v", ErrInvalidField, err)
	}
	if out.DurationMinutes, err = checkDuration(in.DurationMinutes); err != nil {
		return Content{}, fmt.Errorf("%w: duration: %v", ErrInvalidField, err)
	}
	if out.Course, err = optionalValue(in.Course); err != nil {
		return Content{}, fmt.Errorf("%w: course: %v", ErrInvalidField, err)
	}
	if out.Difficulty, err = optionalValue(in.Difficulty); err != nil {
		return Content{}, fmt.Errorf("%w: difficulty: %v", ErrInvalidField, err)
	}
	if out.Cuisine, err = optionalValue(in.Cuisine); err != nil {
		return Content{}, fmt.Errorf("%w: cuisine: %v", ErrInvalidField, err)
	}
	if out.Diets, err = normalizeDiets(in.Diets); err != nil {
		return Content{}, fmt.Errorf("%w: diets: %v", ErrInvalidField, err)
	}
	if out.Seasons, err = normalizeSet(in.Seasons, seasons); err != nil {
		return Content{}, fmt.Errorf("%w: seasons: %v", ErrInvalidField, err)
	}
	// Steps before ingredients: an ingredient may point at a step.
	if out.Steps, err = normalizeSteps(in.Steps); err != nil {
		return Content{}, err
	}
	if out.Ingredients, err = normalizeIngredients(in.Ingredients, len(out.Steps)); err != nil {
		return Content{}, err
	}
	return out, nil
}

// checkVisibility accepts private and households. Public is a valid value
// that the service refuses until the public phase of #285.
func checkVisibility(v Visibility) (Visibility, error) {
	if !v.Valid() {
		return "", fmt.Errorf("%w: %q", ErrInvalidVisibility, v)
	}
	if v == VisibilityPublic {
		return "", ErrPublicDisabled
	}
	return v, nil
}

// checkSourceURL accepts nil or blank (no link) or an absolute http or https
// link with a host. It keeps the link as the author wrote it, only trimmed.
func checkSourceURL(raw *string) (*string, error) {
	link, err := optionalText(raw, MaxSourceURLLength)
	if err != nil || link == nil {
		return link, err
	}
	u, err := url.Parse(*link)
	if err != nil {
		return nil, errors.New("not a link")
	}
	// url.Parse lowercases the scheme, so "HTTPS://…" passes too.
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil, fmt.Errorf("scheme %q, only http and https allowed", u.Scheme)
	}
	// Hostname, not Host: for "http://:80/" Host is ":80", a port without a
	// host name.
	if u.Hostname() == "" {
		return nil, errors.New("no host")
	}
	return link, nil
}

// checkDuration accepts nil (not given) or 1 to MaxDurationMinutes.
func checkDuration(d *int) (*int, error) {
	if d == nil {
		return nil, nil
	}
	if *d < 1 || *d > MaxDurationMinutes {
		return nil, fmt.Errorf("%d is outside 1 to %d", *d, MaxDurationMinutes)
	}
	v := *d
	return &v, nil
}

// validValue is a value of a fixed set, such as Course.
type validValue interface {
	comparable
	Valid() bool
}

// optionalValue accepts nil (not given) or a valid value of its set.
func optionalValue[T validValue](v *T) (*T, error) {
	if v == nil {
		return nil, nil
	}
	if !(*v).Valid() {
		return nil, fmt.Errorf("unknown value %q", fmt.Sprint(*v))
	}
	c := *v
	return &c, nil
}

// normalizeDiets is normalizeSet for diets plus one rule of the concept.
func normalizeDiets(in []Diet) ([]Diet, error) {
	// Assumption of the concept (#285, An4, not confirmed by the owner):
	// "vegan" includes "vegetarian", so the filter "vegetarian" finds vegan
	// recipes too. To drop the rule, delete this block and the case "vegan
	// adds vegetarian" in api/testdata/recipe_content.json; recipes saved
	// meanwhile keep their "vegetarian" until a migration removes it.
	if slices.Contains(in, DietVegan) {
		in = append(slices.Clone(in), DietVegetarian)
	}
	return normalizeSet(in, diets)
}

// normalizeSet checks that every value of in is in all and returns the
// values of all that occur in in, so duplicates drop out and the order is
// that of all. Never nil.
func normalizeSet[T comparable](in, all []T) ([]T, error) {
	for _, v := range in {
		if !slices.Contains(all, v) {
			return nil, fmt.Errorf("unknown value %q", fmt.Sprint(v))
		}
	}
	out := []T{}
	for _, v := range all {
		if slices.Contains(in, v) {
			out = append(out, v)
		}
	}
	return out, nil
}

// normalizeSteps trims every step. An empty step is an error, not dropped:
// ingredients point at steps by their number, which dropping would shift.
func normalizeSteps(in []string) ([]string, error) {
	if len(in) > MaxSteps {
		return nil, fmt.Errorf("%w: %d steps, at most %d allowed", ErrInvalidSteps, len(in), MaxSteps)
	}
	out := make([]string, len(in))
	for i, s := range in {
		var err error
		if out[i], err = requiredText(s, MaxStepLength); err != nil {
			return nil, fmt.Errorf("%w: step %d: %v", ErrInvalidSteps, i+1, err)
		}
	}
	return out, nil
}

// normalizeIngredients checks every ingredient; steps is the number of
// steps an ingredient may point at.
func normalizeIngredients(in []Ingredient, steps int) ([]Ingredient, error) {
	if len(in) < MinIngredients || len(in) > MaxIngredients {
		return nil, fmt.Errorf("%w: %d ingredients, %d to %d allowed", ErrInvalidIngredients, len(in), MinIngredients, MaxIngredients)
	}
	out := make([]Ingredient, len(in))
	for i, ing := range in {
		var err error
		if out[i], err = normalizeIngredient(ing, steps); err != nil {
			return nil, fmt.Errorf("%w: ingredient %d: %v", ErrInvalidIngredients, i+1, err)
		}
	}
	return out, nil
}

// normalizeIngredient checks one ingredient. Its name follows the rules of
// an item name, so it can go onto a shopping list as it is.
func normalizeIngredient(in Ingredient, steps int) (Ingredient, error) {
	out := Ingredient{Optional: in.Optional}
	var err error
	if out.Name, err = requiredText(in.Name, MaxIngredientNameLength); err != nil {
		return Ingredient{}, fmt.Errorf("name: %v", err)
	}
	if in.Quantity != nil {
		q := *in.Quantity
		if math.IsNaN(q) || math.IsInf(q, 0) || q <= 0 || q > MaxQuantity {
			return Ingredient{}, fmt.Errorf("quantity must be above 0 and at most %d", MaxQuantity)
		}
		out.Quantity = &q
	}
	if out.Unit, err = optionalValue(in.Unit); err != nil {
		return Ingredient{}, fmt.Errorf("unit: %v", err)
	}
	if out.Unit != nil && out.Quantity == nil {
		return Ingredient{}, errors.New("unit without a quantity")
	}
	if out.Note, err = optionalText(in.Note, MaxIngredientNoteLength); err != nil {
		return Ingredient{}, fmt.Errorf("note: %v", err)
	}
	if out.Section, err = optionalText(in.Section, MaxSectionLength); err != nil {
		return Ingredient{}, fmt.Errorf("section: %v", err)
	}
	if in.Step != nil {
		s := *in.Step
		if s < 1 || s > steps {
			return Ingredient{}, fmt.Errorf("step %d does not exist, the recipe has %d", s, steps)
		}
		out.Step = &s
	}
	return out, nil
}

// requiredText trims s and checks that it is 1 to maxLen characters.
func requiredText(s string, maxLen int) (string, error) {
	s, err := trimText(s, maxLen)
	if err != nil {
		return "", err
	}
	if s == "" {
		return "", errors.New("empty")
	}
	return s, nil
}

// optionalText trims s and checks its length. nil and blank give nil.
func optionalText(s *string, maxLen int) (*string, error) {
	if s == nil {
		return nil, nil
	}
	t, err := trimText(*s, maxLen)
	if err != nil || t == "" {
		return nil, err
	}
	return &t, nil
}

// trimText trims s and checks that it is at most maxLen characters and that
// PostgreSQL can store it: text columns refuse invalid UTF-8 and the NUL
// character, which JSON can carry as "\u0000".
func trimText(s string, maxLen int) (string, error) {
	if !utf8.ValidString(s) || strings.ContainsRune(s, 0) {
		return "", errors.New("invalid UTF-8 or NUL character")
	}
	s = strings.TrimSpace(s)
	if n := utf8.RuneCountInString(s); n > maxLen {
		return "", fmt.Errorf("%d characters, at most %d allowed", n, maxLen)
	}
	return s, nil
}
