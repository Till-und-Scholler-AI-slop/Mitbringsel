// Package fracindex makes sort keys for a shared, user-defined order
// (ADR 0014). A key is a short string; keys compare byte by byte, and
// between any two keys there is always room for another one. Moving an
// element therefore changes only its own key, never those of its neighbours.
//
// The scheme is the one David Greenspan described and rocicorp's
// fractional-indexing implements (CC0), with base 62 digits. The frontend
// has its own implementation of the same scheme; both read the test cases in
// api/testdata/sortkey.json, so they make the same keys.
//
// A key is an integer part followed by an optional fraction:
//
//   - The first character (the head) gives the length of the integer part,
//     head included: 'a' is 2, 'b' is 3, …, 'z' is 27 for the positive
//     integers, and 'Z' is 2, 'Y' is 3, …, 'A' is 27 for the negative ones.
//     Appending at the end only increments the integer part ("a0", "a1",
//     …, "az", "b00"), so keys grow slowly.
//   - The fraction is what makes room between two neighbours ("a0" < "a0V"
//     < "a1"). It never ends in '0': "a0V" and "a0V0" would be different
//     keys for the same place.
//
// Two differences from the reference: bounds in the wrong order are an
// error instead of being swapped, and a key is never the smallest integer
// alone, which the reference can return when counting down to it.
package fracindex

import (
	"errors"
	"fmt"
	"strings"
)

// MaxLength is the longest key in bytes (all characters are ASCII). Inserting
// into the same gap over and over adds about one character per six
// insertions, so this allows several hundred of them; there is no
// rebalancing (ADR 0014). The database checks the same limit.
const MaxLength = 128

// minLength is the shortest key: a head and one digit.
const minLength = 2

// digits are the base 62 digits in ASCII order, so comparing keys as bytes
// compares them as numbers.
const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

const (
	// zero is the first digit.
	zero byte = '0'
	// base is the number of digits.
	base = len(digits)
)

// smallestInteger is the smallest integer part. It is no valid key: nothing
// could ever be placed before it.
var smallestInteger = "A" + strings.Repeat(string(zero), 26)

// Sentinel errors. Callers tell them apart with errors.Is, because the
// returned error wraps one of them with details (fmt.Errorf with %w).
var (
	// ErrInvalidKey means a key is not of the form above.
	ErrInvalidKey = errors.New("invalid sort key")
	// ErrKeyOrder means KeyBetween got a lower bound that is not less than
	// the upper one.
	ErrKeyOrder = errors.New("sort key a must be less than b")
	// ErrKeyTooLong means the new key would be longer than MaxLength.
	ErrKeyTooLong = errors.New("sort key too long")
)

// errInvariant reports a branch that valid, ordered input cannot reach. It is
// not exported: if it ever shows up, this package has a bug, and a caller
// must not mistake it for a full gap (ErrKeyTooLong).
var errInvariant = errors.New("fracindex: internal invariant violated")

// Validate returns nil if key is a valid sort key, and an error wrapping
// ErrInvalidKey otherwise.
func Validate(key string) error {
	if len(key) < minLength || len(key) > MaxLength {
		return fmt.Errorf("%w: length %d is not between %d and %d", ErrInvalidKey, len(key), minLength, MaxLength)
	}
	for i := 0; i < len(key); i++ {
		if strings.IndexByte(digits, key[i]) < 0 {
			return fmt.Errorf("%w: %q contains a character outside [0-9A-Za-z]", ErrInvalidKey, key)
		}
	}
	intPart, err := integerPart(key)
	if err != nil {
		return err
	}
	if intPart == smallestInteger && len(key) == len(intPart) {
		return fmt.Errorf("%w: %q is the smallest integer", ErrInvalidKey, key)
	}
	if key[len(key)-1] == zero && len(key) > len(intPart) {
		return fmt.Errorf("%w: %q has a fraction ending in %q", ErrInvalidKey, key, zero)
	}
	return nil
}

// KeyBetween returns a key that sorts after a and before b. An empty a means
// "from the start", an empty b "to the end": KeyBetween(last, "") appends,
// KeyBetween("", "") is the first key of an empty list.
//
// Errors: ErrInvalidKey if a or b is not valid, ErrKeyOrder if a is not less
// than b, ErrKeyTooLong if the gap is used up.
func KeyBetween(a, b string) (string, error) {
	if a != "" {
		if err := Validate(a); err != nil {
			return "", err
		}
	}
	if b != "" {
		if err := Validate(b); err != nil {
			return "", err
		}
	}
	if a != "" && b != "" && a >= b {
		return "", fmt.Errorf("%w: %q >= %q", ErrKeyOrder, a, b)
	}
	key, err := keyBetween(a, b)
	if err != nil {
		return "", err
	}
	if len(key) > MaxLength {
		return "", fmt.Errorf("%w: no room between %q and %q", ErrKeyTooLong, a, b)
	}
	return key, nil
}

// keyBetween is KeyBetween for valid, ordered input.
func keyBetween(a, b string) (string, error) {
	switch {
	case a == "" && b == "":
		return "a" + string(zero), nil

	case a == "":
		intB, _ := integerPart(b)
		fracB := b[len(intB):]
		if intB == smallestInteger {
			// No smaller integer: make room in the fraction.
			return intB + midpoint("", fracB), nil
		}
		if intB < b {
			// b has a fraction, so its integer part alone comes before it.
			return intB, nil
		}
		prev, ok := decrementInteger(intB)
		if !ok {
			// Unreachable: the smallest integer is handled above.
			return "", fmt.Errorf("%w: cannot decrement %q", errInvariant, intB)
		}
		if prev == smallestInteger {
			// The smallest integer alone is no valid key (the reference
			// implementation returns it anyway); add a fraction.
			return prev + midpoint("", ""), nil
		}
		return prev, nil

	case b == "":
		intA, _ := integerPart(a)
		fracA := a[len(intA):]
		next, ok := incrementInteger(intA)
		if !ok {
			// a is in the largest integer: make room in the fraction.
			return intA + midpoint(fracA, ""), nil
		}
		return next, nil
	}

	intA, _ := integerPart(a)
	fracA := a[len(intA):]
	intB, _ := integerPart(b)
	fracB := b[len(intB):]
	if intA == intB {
		return intA + midpoint(fracA, fracB), nil
	}
	next, ok := incrementInteger(intA)
	if !ok {
		// Unreachable: a < b, so intA cannot be the largest integer here.
		return "", fmt.Errorf("%w: cannot increment %q", errInvariant, intA)
	}
	if next < b {
		return next, nil
	}
	return intA + midpoint(fracA, ""), nil
}

// integerPart returns the integer part of key, which the head tells the
// length of.
func integerPart(key string) (string, error) {
	n, ok := integerLength(key[0])
	if !ok {
		return "", fmt.Errorf("%w: %q has an invalid head", ErrInvalidKey, key)
	}
	if n > len(key) {
		return "", fmt.Errorf("%w: %q is shorter than its integer part", ErrInvalidKey, key)
	}
	return key[:n], nil
}

// integerLength returns the length of an integer part with the given head.
func integerLength(head byte) (int, bool) {
	switch {
	case head >= 'a' && head <= 'z':
		return int(head-'a') + minLength, true
	case head >= 'A' && head <= 'Z':
		return int('Z'-head) + minLength, true
	}
	return 0, false
}

// midpoint returns a fraction between the fractions a and b. An empty a is
// zero, an empty b is one (the end); a fraction is never empty otherwise
// because it never ends in '0'. It expects a < b.
func midpoint(a, b string) string {
	if b != "" {
		// Skip the common prefix; a is padded with zeros as it may be
		// shorter. b cannot end within the prefix, because a < b.
		n := 0
		for n < len(b) && digitAt(a, n) == b[n] {
			n++
		}
		if n > 0 {
			return b[:n] + midpoint(suffix(a, n), b[n:])
		}
	}
	// The first digits differ.
	digitA := 0
	if a != "" {
		digitA = strings.IndexByte(digits, a[0])
	}
	digitB := base
	if b != "" {
		digitB = strings.IndexByte(digits, b[0])
	}
	if digitB-digitA > 1 {
		// Rounds half up, like Math.round in the reference implementation.
		return string(digits[(digitA+digitB+1)/2])
	}
	// The first digits are neighbours.
	if len(b) > 1 {
		// b without its tail is still greater than a and shorter.
		return b[:1]
	}
	// Keep the first digit of a and find room after it: between "49" and
	// "5" lies "4" + midpoint("9", end), which becomes "495".
	return string(digits[digitA]) + midpoint(suffix(a, 1), "")
}

// digitAt returns the digit of s at i, or zero after its end.
func digitAt(s string, i int) byte {
	if i < len(s) {
		return s[i]
	}
	return zero
}

// suffix returns s from i on, or "" if s is shorter.
func suffix(s string, i int) string {
	if i < len(s) {
		return s[i:]
	}
	return ""
}

// incrementInteger returns the next integer part. It returns false for the
// largest one ("z" followed by 26 'z').
func incrementInteger(x string) (string, bool) {
	head, digs := x[0], []byte(x[1:])
	carry := true
	for i := len(digs) - 1; carry && i >= 0; i-- {
		d := strings.IndexByte(digits, digs[i]) + 1
		if d == base {
			digs[i] = zero
		} else {
			digs[i] = digits[d]
			carry = false
		}
	}
	if !carry {
		return string(head) + string(digs), true
	}
	// All digits rolled over: the next head, with one digit more or less.
	switch head {
	case 'Z':
		return "a" + string(zero), true
	case 'z':
		return "", false
	}
	next := head + 1
	if next > 'a' {
		digs = append(digs, zero)
	} else {
		digs = digs[:len(digs)-1]
	}
	return string(next) + string(digs), true
}

// decrementInteger returns the previous integer part. It returns false for
// the smallest one ("A" followed by 26 '0').
func decrementInteger(x string) (string, bool) {
	last := digits[base-1]
	head, digs := x[0], []byte(x[1:])
	borrow := true
	for i := len(digs) - 1; borrow && i >= 0; i-- {
		d := strings.IndexByte(digits, digs[i]) - 1
		if d < 0 {
			digs[i] = last
		} else {
			digs[i] = digits[d]
			borrow = false
		}
	}
	if !borrow {
		return string(head) + string(digs), true
	}
	// All digits rolled under: the previous head, with one digit more or less.
	switch head {
	case 'a':
		return "Z" + string(last), true
	case 'A':
		return "", false
	}
	prev := head - 1
	if prev < 'Z' {
		digs = append(digs, last)
	} else {
		digs = digs[:len(digs)-1]
	}
	return string(prev) + string(digs), true
}
