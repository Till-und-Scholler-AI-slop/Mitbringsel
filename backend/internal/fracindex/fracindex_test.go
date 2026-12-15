package fracindex

import (
	"encoding/json"
	"errors"
	"math/rand/v2"
	"os"
	"slices"
	"testing"
)

// cases are the test cases shared with the frontend (api/testdata), so the Go
// and the TypeScript keys agree. A null bound decodes to "", the open end.
type cases struct {
	Valid []struct {
		Name string `json:"name"`
		In   string `json:"in"`
	} `json:"valid"`
	Invalid []struct {
		Name string `json:"name"`
		In   string `json:"in"`
	} `json:"invalid"`
	Between []struct {
		Name string `json:"name"`
		A    string `json:"a"`
		B    string `json:"b"`
		Out  string `json:"out"`
	} `json:"between"`
	BetweenErrors []struct {
		Name  string `json:"name"`
		A     string `json:"a"`
		B     string `json:"b"`
		Error string `json:"error"`
	} `json:"betweenErrors"`
	AppendRun struct {
		Count int    `json:"count"`
		Last  string `json:"last"`
	} `json:"appendRun"`
}

func loadCases(t *testing.T) cases {
	t.Helper()
	data, err := os.ReadFile("../../../api/testdata/sortkey.json")
	if err != nil {
		t.Fatalf("read test cases: %v", err)
	}
	var c cases
	if err := json.Unmarshal(data, &c); err != nil {
		t.Fatalf("parse test cases: %v", err)
	}
	return c
}

// errorsByName maps the error names of the test cases to the sentinels.
var errorsByName = map[string]error{
	"invalid": ErrInvalidKey,
	"order":   ErrKeyOrder,
	"tooLong": ErrKeyTooLong,
}

func TestValidate(t *testing.T) {
	c := loadCases(t)
	for _, tc := range c.Valid {
		t.Run("valid/"+tc.Name, func(t *testing.T) {
			if err := Validate(tc.In); err != nil {
				t.Errorf("Validate(%q) = %v, want nil", tc.In, err)
			}
		})
	}
	for _, tc := range c.Invalid {
		t.Run("invalid/"+tc.Name, func(t *testing.T) {
			if err := Validate(tc.In); !errors.Is(err, ErrInvalidKey) {
				t.Errorf("Validate(%q) = %v, want %v", tc.In, err, ErrInvalidKey)
			}
		})
	}
}

func TestKeyBetween(t *testing.T) {
	c := loadCases(t)
	for _, tc := range c.Between {
		t.Run(tc.Name, func(t *testing.T) {
			got, err := KeyBetween(tc.A, tc.B)
			if err != nil || got != tc.Out {
				t.Errorf("KeyBetween(%q, %q) = %q, %v, want %q", tc.A, tc.B, got, err, tc.Out)
			}
		})
	}
	for _, tc := range c.BetweenErrors {
		t.Run("error/"+tc.Name, func(t *testing.T) {
			want, ok := errorsByName[tc.Error]
			if !ok {
				t.Fatalf("unknown error name %q", tc.Error)
			}
			if got, err := KeyBetween(tc.A, tc.B); !errors.Is(err, want) {
				t.Errorf("KeyBetween(%q, %q) = %q, %v, want %v", tc.A, tc.B, got, err, want)
			}
		})
	}
}

// TestAppendRun pins how keys grow when items are only ever appended: the
// migration backfills exactly this sequence (a0..az, b00..bzz, c000..).
func TestAppendRun(t *testing.T) {
	run := loadCases(t).AppendRun
	keys := appendKeys(t, run.Count)
	if got := keys[len(keys)-1]; got != run.Last {
		t.Errorf("key %d = %q, want %q", run.Count, got, run.Last)
	}
	if !slices.IsSorted(keys) {
		t.Error("appended keys are not sorted")
	}
}

// appendKeys returns the first n keys made by appending to an empty list.
func appendKeys(t *testing.T, n int) []string {
	t.Helper()
	keys := make([]string, 0, n)
	last := ""
	for range n {
		next, err := KeyBetween(last, "")
		if err != nil {
			t.Fatalf("KeyBetween(%q, \"\") error = %v", last, err)
		}
		keys = append(keys, next)
		last = next
	}
	return keys
}

// TestRandomInserts inserts keys at random places, the way people drag items
// around, and checks that every key is valid and lands where it was meant to.
func TestRandomInserts(t *testing.T) {
	const inserts = 1000
	// A fixed seed, so a failure can be reproduced.
	rng := rand.New(rand.NewPCG(1, 2))
	var keys []string
	for range inserts {
		i := rng.IntN(len(keys) + 1)
		var a, b string
		if i > 0 {
			a = keys[i-1]
		}
		if i < len(keys) {
			b = keys[i]
		}
		key, err := KeyBetween(a, b)
		if err != nil {
			t.Fatalf("KeyBetween(%q, %q) error = %v", a, b, err)
		}
		if err := Validate(key); err != nil {
			t.Fatalf("KeyBetween(%q, %q) = %q, invalid: %v", a, b, key, err)
		}
		if (a != "" && key <= a) || (b != "" && key >= b) {
			t.Fatalf("KeyBetween(%q, %q) = %q, not between", a, b, key)
		}
		keys = slices.Insert(keys, i, key)
	}
	if !slices.IsSorted(keys) {
		t.Error("keys are not sorted")
	}
}

// TestSameGap checks the growth the ADR names: inserting into the same gap
// over and over lasts several hundred times before the keys get too long.
func TestSameGap(t *testing.T) {
	const atLeast = 600
	for _, tc := range []struct {
		name       string
		towardLeft bool
	}{
		{"toward the left neighbour", true},
		{"toward the right neighbour", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a, b := "a0", "a1"
			n := 0
			for {
				key, err := KeyBetween(a, b)
				if errors.Is(err, ErrKeyTooLong) {
					break
				}
				if err != nil {
					t.Fatalf("KeyBetween(%q, %q) error = %v", a, b, err)
				}
				if tc.towardLeft {
					b = key
				} else {
					a = key
				}
				n++
			}
			if n < atLeast {
				t.Errorf("gap full after %d inserts, want at least %d", n, atLeast)
			}
		})
	}
}
