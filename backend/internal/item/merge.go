package item

import (
	"errors"
	"fmt"
	"math"
	"time"
)

// Field is a field of an item that has its own clock. Changes are merged per
// field (ADR 0004): two people changing different fields both keep their
// change, and only a change to the same field has a winner.
type Field string

const (
	FieldName     Field = "name"
	FieldQuantity Field = "quantity"
	FieldUnit     Field = "unit"
	FieldNote     Field = "note"
	// FieldChecked also covers who checked the item and when: checked_by and
	// checked_at only make sense together with checked, so they travel with
	// its clock.
	FieldChecked Field = "checked"
	// FieldList is the list the item is in: moving an item merges like any
	// other field. Items created before moving existed have no clock for it,
	// so their first move always wins.
	FieldList Field = "listId"
	// FieldSortKey is the place of the item in the shared order of its list
	// (ADR 0014). Items created before sorting existed have no clock for it,
	// so their first reorder always wins.
	FieldSortKey Field = "sortKey"
)

// Valid reports whether f is one of the fields above.
func (f Field) Valid() bool {
	switch f {
	case FieldName, FieldQuantity, FieldUnit, FieldNote, FieldChecked, FieldList, FieldSortKey:
		return true
	}
	return false
}

// Clocks holds the clock of the latest accepted change per field. A field
// without an entry has never been changed since the item was created.
type Clocks map[Field]HLC

// MaxClockSkew is how far ahead of the server a stored clock may be. A clock
// further in the future would win every conflict for a long time, so the
// server stores its own time instead (see Accept).
const MaxClockSkew = 5 * time.Minute

var (
	// ErrUnknownField means a change names a field that has no clock.
	ErrUnknownField = errors.New("unknown item field")
)

// Merge decides which of the incoming changes win. current holds the clocks
// of the stored item, incoming the clock of each field the sender changed
// (all fields of one change usually carry the same clock). deleted says if
// the item is a tombstone, now is the server time.
//
// The result holds the fields that win, with the clock to store for each.
// For those the caller writes the new value; for all others the stored value
// stays. It is empty, not nil, if nothing wins, which is no error: an old
// change from an offline device is simply outdated.
//
// The rules:
//   - Accept decides for each field on its own. Equal clocks do not win, so
//     the same change arriving twice is harmless.
//   - A deleted item accepts nothing: deleting wins over every later edit,
//     even an offline edit made earlier but sent later.
//   - Invalid input (unknown field, invalid clock) fails the whole merge,
//     whether or not the item happens to be deleted.
func Merge(current, incoming Clocks, deleted bool, now time.Time) (Clocks, error) {
	won := Clocks{}
	for field, sent := range incoming {
		if !field.Valid() {
			return nil, fmt.Errorf("%w: %q", ErrUnknownField, field)
		}
		// A field without a clock reads as "", which is smaller than any.
		clock, wins, err := Accept(current[field], sent, now)
		if err != nil {
			return nil, fmt.Errorf("field %q: %w", field, err)
		}
		if wins && !deleted {
			won[field] = clock
		}
	}
	return won, nil
}

// Accept is the one rule for clocks (docs/sync.md): it says whether a change
// wins against the stored one, and which clock to store for it. stored is ""
// if there is none yet, sent is the clock exactly as the device sent it, now
// is the server time. Everything that merges by clock goes through here, also
// the categories of package itemcategory.
//
// The change wins if sent is greater than stored. sent is compared as it is,
// even if it is far in the future: a device that runs ahead has stamped its
// changes in the right order, and it is above everything it has seen.
//
// But a clock more than MaxClockSkew ahead of now is not stored. The change
// gets the server time instead, with the counter and the node of the device.
// If that is not greater than stored, it gets the smallest step above stored:
// the same time and the counter plus one.
//
// So the clock of a field only ever grows, which clients rely on, and it is
// never greater than the one the device sent. The latter keeps the changes of
// one device in order: its next clock is greater than sent, so it wins, too.
func Accept(stored, sent HLC, now time.Time) (clock HLC, wins bool, err error) {
	p, err := sent.parts()
	if err != nil {
		return "", false, err
	}
	// Comparing the strings is comparing the clocks (see HLC).
	if sent <= stored {
		return "", false, nil
	}
	if !time.UnixMilli(p.wallMs).After(now.Add(MaxClockSkew)) {
		return sent, true, nil
	}
	limited, err := NewHLC(now, p.counter, p.node)
	if err != nil {
		return "", false, err
	}
	if limited > stored {
		return limited, true, nil
	}

	s, err := stored.parts()
	if err != nil {
		// %v, not %w: the request is fine, so this must not look like
		// invalid input.
		return "", false, fmt.Errorf("stored clock %q: %v", stored, err)
	}
	switch {
	case s.wallMs == p.wallMs && s.counter == p.counter:
		// Only the node is greater. One more would be above sent, and sent
		// is no further in the future than what is stored already (the
		// server time was wrong once).
		return sent, true, nil
	case s.counter == math.MaxUint16:
		// The counter is full: take the next millisecond, like Clock.Next.
		return formatHLC(s.wallMs+1, 0, p.node), true, nil
	default:
		return formatHLC(s.wallMs, s.counter+1, p.node), true, nil
	}
}
