package httpapi

import (
	"net/http"

	"github.com/google/uuid"

	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/item"
)

const (
	itemsBatchPath = listItemsPath + "/batch"

	// maxItemsBatchBodyBytes leaves room for item.MaxBatchItems entries with
	// every text at its limit: an update has up to 1,600 characters (two
	// notes, and the name and note of the fallback), which is about 3.5 KiB
	// with two bytes each. Only a batch full of such texts in characters of
	// three or four bytes, like emoji, would not fit.
	maxItemsBatchBodyBytes = 512 << 10 // 512 KiB
)

// addItemsBatchRequest is the body of POST /lists/{listId}/items/batch
// (AddItemsBatchRequest in the contract). It is written by hand because the
// generated type cannot tell a missing field of the note from an empty one.
type addItemsBatchRequest struct {
	RecipeID uuid.UUID             `json:"recipeId"`
	Clock    string                `json:"clock"`
	Creates  []apigen.BatchNewItem `json:"creates"`
	Updates  []batchItemUpdate     `json:"updates"`
}

// batchItemUpdate is the generated type with another Note. The embedded
// struct brings its fields along; where both have a field "note", Go takes
// the outer one, in code as well as when decoding JSON.
type batchItemUpdate struct {
	apigen.BatchItemUpdate
	Note *batchNoteChange `json:"note"`
}

// batchNoteChange is BatchNoteChange in the contract. Both fields are
// required. A missing "to" must not pass as an empty text: that would remove
// the note of the item.
type batchNoteChange struct {
	From optionalField[string] `json:"from"`
	To   *string               `json:"to"`
}

// batch translates the body into the domain batch. It returns false if a
// required field is missing that the service could not notice.
func (req addItemsBatchRequest) batch() (item.Batch, bool) {
	// A missing array or null decodes to nil, an empty array to an empty
	// slice.
	if req.RecipeID == uuid.Nil || req.Creates == nil || req.Updates == nil {
		return item.Batch{}, false
	}
	b := item.Batch{
		RecipeID: req.RecipeID,
		Creates:  make([]item.NewItem, len(req.Creates)),
		Updates:  make([]item.BatchUpdate, len(req.Updates)),
	}
	for i, n := range req.Creates {
		b.Creates[i] = newBatchItem(n)
	}
	for i, u := range req.Updates {
		b.Updates[i] = item.BatchUpdate{
			ItemID:   u.ItemID,
			Quantity: u.Quantity,
			Unit:     domainUnit(u.Unit),
			Fallback: newBatchItem(u.Fallback),
		}
		if u.Note == nil {
			continue
		}
		if !u.Note.From.set || u.Note.To == nil {
			return item.Batch{}, false
		}
		b.Updates[i].Note = &item.NoteChange{From: u.Note.From.value, To: u.Note.To}
	}
	return b, true
}

// newBatchItem translates a new item of a batch. A missing ID stays the zero
// UUID, which the service refuses.
func newBatchItem(n apigen.BatchNewItem) item.NewItem {
	out := item.NewItem{ID: n.ID, Name: n.Name, Quantity: n.Quantity, Unit: domainUnit(n.Unit), Note: n.Note}
	// No key lets the server append the item, as in createItemHandler.
	if n.SortKey != nil {
		out.SortKey = item.Some(*n.SortKey)
	}
	return out
}

// domainUnit translates a unit of the API; nil stays nil. The service checks
// whether it is a known one.
func domainUnit(u *apigen.Unit) *item.Unit {
	if u == nil {
		return nil
	}
	unit := item.Unit(*u)
	return &unit
}

// addItemsBatchHandler puts the ingredients of a recipe on a list and
// answers with the state of every item the request names (ADR 0017).
func addItemsBatchHandler(items ItemService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, listID, ok := actorAndListFrom(w, r)
		if !ok {
			return
		}
		var req addItemsBatchRequest
		if !decodeBodyMax(w, r, &req, maxItemsBatchBodyBytes) {
			return
		}
		batch, valid := req.batch()
		if !valid {
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return
		}
		// Unlike in createItemHandler the server does not stamp a batch
		// without a clock: a repeated batch is recognised by the clock.
		clock, err := item.ParseHLC(req.Clock)
		if err != nil {
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return
		}

		result, err := items.AddBatch(r.Context(), actor, listID, batch, clock)
		if err != nil {
			writeItemError(w, "add items batch", err)
			return
		}

		// make instead of nil slices, so "none" is [] and not null.
		resp := apigen.AddItemsBatchResult{
			Items:   make([]apigen.Item, len(result.Items)),
			Deleted: make([]apigen.DeletedItem, len(result.Deleted)),
		}
		for i, it := range result.Items {
			resp.Items[i] = newItemResponse(it)
		}
		for i, it := range result.Deleted {
			resp.Deleted[i] = apigen.DeletedItem{ItemID: it.ID, ServerSeq: it.ServerSeq}
		}
		writeJSON(w, http.StatusOK, resp)
	}
}
