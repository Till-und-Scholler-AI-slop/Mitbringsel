package item

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/activity"
	"tuolino/internal/recipe"
	"tuolino/internal/suggestion"
)

// AddBatch puts the ingredients of a recipe on a list: new items, and new
// amounts for items that are already there (ADR 0017). Everything is stored
// or nothing. Invalid input refuses the whole batch; what changed on the
// list meanwhile is no error, see batchRun.update.
//
// The client may send the same batch again after a lost answer. The second
// time changes nothing and answers with the state of today.
//
// It returns ErrListNotFound if the list is gone or the actor may not see it.
func (s *Service) AddBatch(ctx context.Context, actor, listID uuid.UUID, b Batch, clock HLC) (BatchResult, error) {
	// Access first: an outsider must not learn anything about the rules.
	l, err := s.requireList(ctx, actor, listID)
	if errors.Is(err, ErrNotFound) {
		return BatchResult{}, ErrListNotFound
	}
	if err != nil {
		return BatchResult{}, err
	}
	if b, err = validateBatch(b); err != nil {
		return BatchResult{}, err
	}
	now := s.now()
	clocks, err := newItemClocks(clock, now)
	if err != nil {
		return BatchResult{}, fmt.Errorf("add batch: %w", err)
	}

	// Every attempt starts with a fresh run, so nothing of an attempt that
	// was rolled back is answered or published.
	var run *batchRun
	attempt := func(tx Repository) error {
		run = &batchRun{
			tx:      tx,
			groupID: l.GroupID,
			listID:  listID,
			actor:   actor,
			batch:   b,
			sent:    clock,
			clocks:  clocks,
			now:     now,
		}
		return run.write(ctx)
	}
	err = s.repo.InTx(ctx, attempt)
	if errors.Is(err, ErrIDTaken) {
		// Either the same batch arrived twice at once and the other request
		// was faster: it has committed now, so the second attempt finds its
		// items and answers with them. Or the ID belongs to another
		// household, and the second attempt fails the same way.
		err = s.repo.InTx(ctx, attempt)
	}
	if err != nil {
		return BatchResult{}, fmt.Errorf("add batch: %w", err)
	}

	// One event for all of them, and none if nothing changed.
	if len(run.changed) > 0 {
		s.pub.ItemsChanged(ctx, l.GroupID, actor, run.changed)
		s.pub.ActivityCreated(ctx, run.entry)
	}
	return run.result(), nil
}

// batchRun is one attempt to store a batch, inside one transaction. Its
// fields save passing the same ten values from method to method.
type batchRun struct {
	tx      Repository
	groupID uuid.UUID
	listID  uuid.UUID
	actor   uuid.UUID
	batch   Batch
	// sent is the clock of the batch as the device sent it. Changes to
	// existing items are merged with it (see Accept). It is the same every
	// time the batch arrives, so it also recognises a repeat.
	sent HLC
	// clocks are the ones of a new item: every field has the clock of the
	// batch, or the server time if that clock ran too far ahead (see Accept).
	clocks Clocks
	now    time.Time

	// recipeID is nil if the actor may not read the recipe (any more).
	recipeID *uuid.UUID
	// lastKey is the largest sort key of the list so far.
	lastKey string
	// named holds the items the batch names, as they are stored now. Only
	// look items up in it: the order of a map is random, so everything that
	// has an order goes through the batch instead.
	named map[uuid.UUID]Item
	// changed are the items this run created or changed.
	changed []Item
	entry   activity.Entry
}

// write stores the batch. The locks are always taken in the same order, so
// two transactions cannot wait for each other (ADR 0017): the actor, the
// household, the list, the recipe, the existing items by ID, and last the
// history by key.
func (r *batchRun) write(ctx context.Context) error {
	if err := r.tx.LockList(ctx, r.actor, r.groupID, r.listID); err != nil {
		return err
	}
	source, err := r.tx.RecipeSource(ctx, r.actor, r.groupID, r.batch.RecipeID)
	switch {
	case errors.Is(err, recipe.ErrNotFound):
		// Deleted, or no longer shared with the actor. The ingredients are
		// needed all the same, only without a reference.
	case err != nil:
		return fmt.Errorf("read recipe: %w", err)
	default:
		r.recipeID = &source.ID
	}

	stored, err := r.tx.LockInGroup(ctx, r.groupID, r.batch.ids())
	if err != nil {
		return fmt.Errorf("lock items: %w", err)
	}
	r.setNamed(stored)
	if r.knowsNewID() {
		return nil
	}
	// Only now, with the items locked: if the same batch is being stored by
	// another request, LockInGroup has waited for it, and its entry is
	// visible. If there was nothing to lock, both only create items, and the
	// second one fails at their IDs (see AddBatch).
	repeated, err := r.tx.HasBatch(ctx, r.groupID, r.sent)
	if err != nil {
		return fmt.Errorf("look for the batch: %w", err)
	}
	if repeated {
		// Read again: LockInGroup may have started before the other request
		// was done, and then it has missed the fallbacks that one created.
		if stored, err = r.tx.ListInGroup(ctx, r.groupID, r.batch.ids()); err != nil {
			return fmt.Errorf("read items again: %w", err)
		}
		r.setNamed(stored)
		return nil
	}

	if r.lastKey, err = r.tx.MaxSortKey(ctx, r.listID); err != nil {
		return fmt.Errorf("max sort key: %w", err)
	}
	for _, n := range r.batch.Creates {
		if err := r.create(ctx, n); err != nil {
			return err
		}
	}
	for _, u := range r.batch.Updates {
		if err := r.update(ctx, u); err != nil {
			return err
		}
	}
	if len(r.changed) == 0 {
		return nil
	}

	count, sent := len(r.changed), string(r.sent)
	r.entry, err = r.tx.RecordActivity(ctx, activity.NewEntry{
		GroupID: r.groupID,
		ListID:  r.listID,
		ActorID: &r.actor,
		Kind:    activity.KindRecipeAdded,
		Detail: &activity.Detail{
			Count:    &count,
			RecipeID: r.recipeID,
			// nil unless every member may read the recipe, because all of
			// them see the entry.
			RecipeName: source.SharedTitle,
			BatchClock: &sent,
		},
		CreatedAt: r.now,
	})
	if err != nil {
		return fmt.Errorf("record activity: %w", err)
	}
	names := make([]string, len(r.changed))
	for i, it := range r.changed {
		names[i] = it.Name
	}
	err = r.tx.RecordHistoryUses(ctx, suggestion.Uses{GroupID: r.groupID, Names: names, UsedAt: r.now})
	if err != nil {
		return fmt.Errorf("record history: %w", err)
	}
	return nil
}

// setNamed takes over the items the batch names, as they are stored.
func (r *batchRun) setNamed(stored []Item) {
	r.named = make(map[uuid.UUID]Item, len(stored))
	for _, it := range stored {
		r.named[it.ID] = it
	}
}

// knowsNewID reports whether one of the IDs the client made up for the batch
// exists. Then the batch was stored before: that happens as a whole, so one
// is enough, wherever that item is now and even if it was deleted. A batch
// that only changed existing items leaves no such ID; the entry in the
// activity tells there.
func (r *batchRun) knowsNewID() bool {
	for _, n := range r.batch.Creates {
		if _, ok := r.named[n.ID]; ok {
			return true
		}
	}
	for _, u := range r.batch.Updates {
		if _, ok := r.named[u.Fallback.ID]; ok {
			return true
		}
	}
	return false
}

// create stores a new item from the recipe.
func (r *batchRun) create(ctx context.Context, n NewItem) error {
	sortKey := n.SortKey.Value
	if !n.SortKey.Set {
		var err error
		if sortKey, err = keyAfter(r.lastKey); err != nil {
			return err
		}
	}
	created, err := r.tx.Create(ctx, Item{
		ID:        n.ID,
		ListID:    r.listID,
		Name:      n.Name,
		Quantity:  n.Quantity,
		Unit:      n.Unit,
		Note:      n.Note,
		SortKey:   sortKey,
		RecipeID:  r.recipeID,
		CreatedBy: &r.actor,
		Clocks:    r.clocks,
	})
	if err != nil {
		return err
	}
	r.lastKey = max(r.lastKey, sortKey)
	r.store(created)
	return nil
}

// update gives an existing item its new total. What happened to the item
// since the client read it decides:
//   - Someone changed the amount later: theirs stays, like in every other
//     conflict (ADR 0004).
//   - The item is no longer open on this list (deleted, checked, moved, or
//     unknown): nobody would buy the ingredient, so the fallback becomes a
//     new item. The old one stays as it is.
//   - Otherwise the amount is written, and the note if it is still the one
//     the client saw.
func (r *batchRun) update(ctx context.Context, u BatchUpdate) error {
	current, known := r.named[u.ItemID]
	if !known {
		return r.create(ctx, u.Fallback)
	}
	incoming := Clocks{FieldQuantity: r.sent, FieldUnit: r.sent}
	if u.Note != nil {
		incoming[FieldNote] = r.sent
	}
	// false for deleted: the clocks alone have to say whether this change is
	// outdated. A tombstone is handled below.
	won, err := Merge(current.Clocks, incoming, false, r.now)
	if err != nil {
		return err
	}
	// Both or neither: "700" from here and "kg" from someone else would make
	// 700 kg.
	_, quantityWon := won[FieldQuantity]
	_, unitWon := won[FieldUnit]
	if !quantityWon || !unitWon {
		return nil
	}
	if current.Deleted() || current.Checked || current.ListID != r.listID {
		return r.create(ctx, u.Fallback)
	}

	change := Change{Quantity: Some(&u.Quantity), Unit: Some(u.Unit)}
	if u.Note != nil {
		change.Note = Some(u.Note.To)
		// The user did not edit the note, the app only adds to it. So even
		// with the newer clock it must not replace a note the client has
		// never seen.
		if !equalPtr(current.Note, u.Note.From) {
			delete(won, FieldNote)
		}
	}
	updated, err := r.tx.Apply(ctx, u.ItemID, Update{
		Change:    change.only(won),
		UpdatedBy: &r.actor,
		UpdatedAt: r.now,
		Clocks:    won,
	})
	if err != nil {
		return err
	}
	r.store(updated)
	return nil
}

// store remembers an item this run has written.
func (r *batchRun) store(it Item) {
	r.named[it.ID] = it
	r.changed = append(r.changed, it)
}

// result answers with every item the batch names, in the order of the batch.
func (r *batchRun) result() BatchResult {
	var out BatchResult
	for _, id := range r.batch.ids() {
		it, ok := r.named[id]
		switch {
		case !ok: // an unknown item, or a fallback that was not needed
		case it.Deleted():
			out.Deleted = append(out.Deleted, it)
		default:
			out.Items = append(out.Items, it)
		}
	}
	return out
}

// validateBatch checks and cleans a batch. It returns new slices: the ones
// of the caller stay as they are.
func validateBatch(b Batch) (Batch, error) {
	if n := len(b.Creates) + len(b.Updates); n < 1 || n > MaxBatchItems {
		return Batch{}, fmt.Errorf("%w: %d entries, want 1 to %d", ErrInvalidBatch, n, MaxBatchItems)
	}
	out := Batch{
		RecipeID: b.RecipeID,
		Creates:  make([]NewItem, len(b.Creates)),
		Updates:  make([]BatchUpdate, len(b.Updates)),
	}
	var err error
	for i, n := range b.Creates {
		if out.Creates[i], err = validateNew(n); err != nil {
			return Batch{}, fmt.Errorf("create %d: %w", i, err)
		}
	}
	for i, u := range b.Updates {
		if out.Updates[i], err = validateBatchUpdate(u); err != nil {
			return Batch{}, fmt.Errorf("update %d: %w", i, err)
		}
	}
	// An ID may appear once in the whole batch, whatever its role. Otherwise
	// an item could get two totals, or a new item could look like a repeat.
	seen := make(map[uuid.UUID]bool)
	for _, id := range out.ids() {
		if seen[id] {
			return Batch{}, fmt.Errorf("%w: ID %s appears twice", ErrInvalidBatch, id)
		}
		seen[id] = true
	}
	return out, nil
}

// validateBatchUpdate checks and cleans one update of a batch.
func validateBatchUpdate(u BatchUpdate) (BatchUpdate, error) {
	if u.ItemID == uuid.Nil {
		return BatchUpdate{}, ErrInvalidID
	}
	if _, err := checkQuantity(&u.Quantity); err != nil {
		return BatchUpdate{}, err
	}
	var err error
	if u.Unit, err = checkUnit(u.Unit); err != nil {
		return BatchUpdate{}, err
	}
	if u.Note != nil {
		// Cleaned like the stored note, so the two can be compared.
		var note NoteChange
		if note.From, err = normalizeNote(u.Note.From); err != nil {
			return BatchUpdate{}, err
		}
		if note.To, err = normalizeNote(u.Note.To); err != nil {
			return BatchUpdate{}, err
		}
		u.Note = &note
	}
	if u.Fallback, err = validateNew(u.Fallback); err != nil {
		return BatchUpdate{}, fmt.Errorf("fallback: %w", err)
	}
	return u, nil
}
