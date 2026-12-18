package recipe

import (
	"bytes"
	"encoding/json"
	"errors"
	"maps"
	"math"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"

	"tuolino/internal/httpapi/apigen"
)

// recipeCases are the test cases shared with the frontend
// (api/testdata/recipe_content.json), so both sides check a recipe the same
// way. Values are kept as decoded JSON until expand has resolved the repeat
// helpers.
type recipeCases struct {
	Base  map[string]any `json:"base"`
	Valid []struct {
		Name string         `json:"name"`
		In   map[string]any `json:"in"`
		Want map[string]any `json:"want"`
	} `json:"valid"`
	Invalid []struct {
		Name  string         `json:"name"`
		In    map[string]any `json:"in"`
		Error string         `json:"error"`
	} `json:"invalid"`
}

// errorCodes maps the error codes of the shared cases to the errors of this
// package. The handler maps them the same way once it exists (step A4).
var errorCodes = map[string]error{
	string(apigen.ErrorCodeRecipeTitleInvalid):       ErrInvalidTitle,
	string(apigen.ErrorCodeRecipeServingsInvalid):    ErrInvalidServings,
	string(apigen.ErrorCodeRecipeVisibilityInvalid):  ErrInvalidVisibility,
	string(apigen.ErrorCodeRecipePublicDisabled):     ErrPublicDisabled,
	string(apigen.ErrorCodeRecipeFieldInvalid):       ErrInvalidField,
	string(apigen.ErrorCodeRecipeStepsInvalid):       ErrInvalidSteps,
	string(apigen.ErrorCodeRecipeIngredientsInvalid): ErrInvalidIngredients,
}

func loadRecipeCases(t *testing.T) recipeCases {
	t.Helper()
	data, err := os.ReadFile("../../../api/testdata/recipe_content.json")
	if err != nil {
		t.Fatalf("read test cases: %v", err)
	}
	var c recipeCases
	if err := json.Unmarshal(data, &c); err != nil {
		t.Fatalf("parse test cases: %v", err)
	}
	return c
}

// expand resolves the helpers of the shared cases in a decoded JSON value:
// {"repeat": s, "times": n} (with an optional "prefix") becomes the string,
// {"repeatList": v, "times": n} a list of n copies of v.
func expand(v any) any {
	switch v := v.(type) {
	case map[string]any:
		times, _ := v["times"].(float64)
		if s, ok := v["repeat"].(string); ok {
			prefix, _ := v["prefix"].(string)
			return prefix + strings.Repeat(s, int(times))
		}
		if item, ok := v["repeatList"]; ok {
			list := make([]any, int(times))
			for i := range list {
				list[i] = expand(item)
			}
			return list
		}
		out := make(map[string]any, len(v))
		for k, e := range v {
			out[k] = expand(e)
		}
		return out
	case []any:
		out := make([]any, len(v))
		for i, e := range v {
			out[i] = expand(e)
		}
		return out
	}
	return v
}

// caseContent puts the fields of in over base and decodes the result as the
// API would: into the contract type, refusing unknown fields so a typo in
// the shared cases fails instead of being ignored.
func caseContent(t *testing.T, base, in map[string]any) Content {
	t.Helper()
	merged := maps.Clone(base)
	maps.Copy(merged, in)
	data, err := json.Marshal(expand(merged))
	if err != nil {
		t.Fatalf("encode case: %v", err)
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	var api apigen.RecipeContent
	if err := dec.Decode(&api); err != nil {
		t.Fatalf("decode case as RecipeContent: %v", err)
	}
	return fromAPI(api)
}

// fromAPI turns the contract type into Content, like the handler will.
// The types differ only in name, so this is a field-by-field copy.
func fromAPI(in apigen.RecipeContent) Content {
	out := Content{
		Title:           in.Title,
		Servings:        in.Servings,
		Visibility:      Visibility(in.Visibility),
		Description:     in.Description,
		SourceURL:       in.SourceURL,
		DurationMinutes: in.DurationMinutes,
		Course:          (*Course)(in.Course),
		Difficulty:      (*Difficulty)(in.Difficulty),
		Cuisine:         (*Cuisine)(in.Cuisine),
		Steps:           in.Steps,
	}
	for _, d := range in.Diets {
		out.Diets = append(out.Diets, Diet(d))
	}
	for _, s := range in.Seasons {
		out.Seasons = append(out.Seasons, Season(s))
	}
	for _, i := range in.Ingredients {
		out.Ingredients = append(out.Ingredients, Ingredient{
			Name:     i.Name,
			Quantity: i.Quantity,
			Unit:     (*IngredientUnit)(i.Unit),
			Note:     i.Note,
			Optional: i.Optional != nil && *i.Optional,
			Section:  i.Section,
			Step:     i.Step,
		})
	}
	return out
}

// answerJSON is c in the shape of the answer (every field present), decoded
// back into plain JSON values so it compares with the shared cases.
func answerJSON(t *testing.T, c Content) map[string]any {
	t.Helper()
	ingredients := make([]map[string]any, len(c.Ingredients))
	for i, ing := range c.Ingredients {
		ingredients[i] = map[string]any{
			"name": ing.Name, "quantity": ing.Quantity, "unit": ing.Unit, "note": ing.Note,
			"optional": ing.Optional, "section": ing.Section, "step": ing.Step,
		}
	}
	data, err := json.Marshal(map[string]any{
		"title": c.Title, "servings": c.Servings, "visibility": c.Visibility,
		"description": c.Description, "durationMinutes": c.DurationMinutes, "sourceUrl": c.SourceURL,
		"course": c.Course, "diets": c.Diets, "difficulty": c.Difficulty, "seasons": c.Seasons,
		"cuisine": c.Cuisine, "ingredients": ingredients, "steps": c.Steps,
	})
	if err != nil {
		t.Fatalf("encode result: %v", err)
	}
	var out map[string]any
	if err := json.Unmarshal(data, &out); err != nil {
		t.Fatalf("decode result: %v", err)
	}
	return out
}

func TestNormalizeContent_sharedCases(t *testing.T) {
	cases := loadRecipeCases(t)

	for _, tc := range cases.Valid {
		t.Run(tc.Name, func(t *testing.T) {
			got, err := normalizeContent(caseContent(t, cases.Base, tc.In))
			if err != nil {
				t.Fatalf("normalizeContent() error = %v", err)
			}
			answer := answerJSON(t, got)
			for field, want := range tc.Want {
				if want := expand(want); !reflect.DeepEqual(answer[field], want) {
					t.Errorf("%s = %v, want %v", field, shorten(answer[field]), shorten(want))
				}
			}
		})
	}
	for _, tc := range cases.Invalid {
		t.Run(tc.Name, func(t *testing.T) {
			want, ok := errorCodes[tc.Error]
			if !ok {
				t.Fatalf("unknown error code %q in the test cases", tc.Error)
			}
			_, err := normalizeContent(caseContent(t, cases.Base, tc.In))
			if !errors.Is(err, want) {
				t.Errorf("normalizeContent() error = %v, want %v", err, want)
			}
		})
	}
}

// shorten keeps long values in failure messages readable.
func shorten(v any) string {
	s, _ := json.Marshal(v)
	if len(s) > 120 {
		return string(s[:120]) + "…"
	}
	return string(s)
}

// validContent is a valid minimal recipe for the backend-only cases.
func validContent() Content {
	return Content{Title: "Pfannkuchen", Servings: 4, Visibility: VisibilityPrivate}
}

// TestNormalizeContent covers what the shared cases cannot: input the
// frontend never sends or JSON cannot carry, and Go details.
func TestNormalizeContent(t *testing.T) {
	ptr := func(f float64) *float64 { return &f }
	tests := []struct {
		name    string
		change  func(c *Content)
		wantErr error
	}{
		{name: "NUL character in the title", change: func(c *Content) { c.Title = "Pfann\x00kuchen" }, wantErr: ErrInvalidTitle},
		{name: "invalid UTF-8 in the title", change: func(c *Content) { c.Title = "Pfannkuchen\xff" }, wantErr: ErrInvalidTitle},
		{name: "NUL character in a step", change: func(c *Content) { c.Steps = []string{"Rühren\x00"} }, wantErr: ErrInvalidSteps},
		{name: "NUL character in a note", change: func(c *Content) {
			note := "\x00"
			c.Ingredients = []Ingredient{{Name: "Mehl", Note: &note}}
		}, wantErr: ErrInvalidIngredients},
		{name: "NaN quantity", change: func(c *Content) {
			c.Ingredients = []Ingredient{{Name: "Mehl", Quantity: ptr(math.NaN())}}
		}, wantErr: ErrInvalidIngredients},
		{name: "infinite quantity", change: func(c *Content) {
			c.Ingredients = []Ingredient{{Name: "Mehl", Quantity: ptr(math.Inf(1))}}
		}, wantErr: ErrInvalidIngredients},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := validContent()
			tt.change(&c)

			_, err := normalizeContent(c)

			if !errors.Is(err, tt.wantErr) {
				t.Errorf("normalizeContent() error = %v, want %v", err, tt.wantErr)
			}
		})
	}
}

// pgx stores a nil slice as NULL, which the NOT NULL array columns refuse.
func TestNormalizeContent_neverNilSlices(t *testing.T) {
	got, err := normalizeContent(validContent())
	if err != nil {
		t.Fatalf("normalizeContent() error = %v", err)
	}
	if got.Diets == nil || got.Seasons == nil || got.Steps == nil || got.Ingredients == nil {
		t.Errorf("got nil slices: diets %v, seasons %v, steps %v, ingredients %v",
			got.Diets == nil, got.Seasons == nil, got.Steps == nil, got.Ingredients == nil)
	}
}

// The result shares nothing with the input, and the input stays as it was.
func TestNormalizeContent_leavesInputAlone(t *testing.T) {
	quantity := 2.0
	note := " gesiebt "
	in := validContent()
	in.Diets = []Diet{DietVegan}
	in.Steps = []string{" Rühren "}
	in.Ingredients = []Ingredient{{Name: " Mehl ", Quantity: &quantity, Note: &note}}

	got, err := normalizeContent(in)
	if err != nil {
		t.Fatalf("normalizeContent() error = %v", err)
	}

	if !slices.Equal(in.Diets, []Diet{DietVegan}) || in.Steps[0] != " Rühren " ||
		in.Ingredients[0].Name != " Mehl " || note != " gesiebt " {
		t.Errorf("input changed: %+v", in)
	}
	*got.Ingredients[0].Quantity = 5
	if quantity != 2 {
		t.Error("result shares the quantity with the input")
	}
}
