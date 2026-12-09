package item

import (
	"time"

	"github.com/google/uuid"

	"tuolino/internal/activity"
)

// activityForUpdate builds the activity entries for an accepted Update. Only
// fields that won the merge AND actually changed their value produce an entry,
// so a no-op update (e.g. moving to the same list or re-checking an already
// checked item) writes nothing.
//
// Combined edits (such as editing fields while moving in the item form,
// ADR 0008) produce separate entries in the same transaction: changed first,
// then checked/unchecked, then moved (so newest-first shows moved on top).
func activityForUpdate(groupID, actor uuid.UUID, before, after Item, won Clocks, now time.Time) []activity.NewEntry {
	var entries []activity.NewEntry

	if detail := changedDetail(before, after, won); detail != nil {
		name := after.Name
		entries = append(entries, activity.NewEntry{
			GroupID:   groupID,
			ListID:    after.ListID,
			ActorID:   &actor,
			Kind:      activity.KindChanged,
			ItemName:  &name,
			Detail:    detail,
			CreatedAt: now,
		})
	}

	if _, ok := won[FieldChecked]; ok && after.Checked != before.Checked {
		kind := activity.KindUnchecked
		if after.Checked {
			kind = activity.KindChecked
		}
		name := after.Name
		entries = append(entries, activity.NewEntry{
			GroupID:   groupID,
			ListID:    after.ListID,
			ActorID:   &actor,
			Kind:      kind,
			ItemName:  &name,
			CreatedAt: now,
		})
	}

	if _, ok := won[FieldList]; ok && after.ListID != before.ListID {
		name := after.Name
		from := before.ListID
		entries = append(entries, activity.NewEntry{
			GroupID:   groupID,
			ListID:    after.ListID,
			ActorID:   &actor,
			Kind:      activity.KindMoved,
			ItemName:  &name,
			Detail:    &activity.Detail{FromListID: &from},
			CreatedAt: now,
		})
	}

	return entries
}

// changedDetail returns the detail for a KindChanged entry if at least one of
// name, quantity, unit or note won the merge and actually changed value.
func changedDetail(before, after Item, won Clocks) *activity.Detail {
	_, nameWon := won[FieldName]
	_, qtyWon := won[FieldQuantity]
	_, unitWon := won[FieldUnit]
	_, noteWon := won[FieldNote]

	nameChanged := nameWon && after.Name != before.Name
	qtyChanged := qtyWon && !equalPtr(before.Quantity, after.Quantity)
	unitChanged := unitWon && !equalPtr(before.Unit, after.Unit)
	noteChanged := noteWon && !equalPtr(before.Note, after.Note)

	if !nameChanged && !qtyChanged && !unitChanged && !noteChanged {
		return nil
	}

	d := &activity.Detail{}
	if nameChanged {
		d.Fields = append(d.Fields, activity.ChangedName)
		n := after.Name
		d.Name = &n
	}
	if qtyChanged {
		d.Fields = append(d.Fields, activity.ChangedQuantity)
	}
	if unitChanged {
		d.Fields = append(d.Fields, activity.ChangedUnit)
	}
	if qtyChanged || unitChanged {
		// Include both quantity and unit whenever either changed, so the UI
		// can render "2 l" rather than a bare "2" or "l".
		if after.Quantity != nil {
			q := *after.Quantity
			d.Quantity = &q
		}
		if after.Unit != nil {
			u := string(*after.Unit)
			d.Unit = &u
		}
	}
	if noteChanged {
		d.Fields = append(d.Fields, activity.ChangedNote)
		if after.Note != nil {
			n := *after.Note
			d.Note = &n
		}
	}
	return d
}

func equalPtr[T comparable](a, b *T) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return *a == *b
}
