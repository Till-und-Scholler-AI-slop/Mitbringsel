package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"github.com/google/uuid"

	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/item"
	"tuolino/internal/itemcategory"
	"tuolino/internal/suggestion"
)

const groupItemCategoriesPath = groupPath + "/item-categories"

// ItemCategoryService is everything the handlers need from item categories.
// *itemcategory.Service satisfies it; tests use a fake.
type ItemCategoryService interface {
	Set(ctx context.Context, actor, groupID uuid.UUID, a itemcategory.Assignment) (suggestion.Suggestion, error)
}

// setItemCategoryRequest is the body of PUT /groups/{groupId}/item-categories
// (SetItemCategoryRequest in the contract). It is written by hand because the
// generated type cannot tell a missing category from null, and null removes
// the assignment.
type setItemCategoryRequest struct {
	Name     string                               `json:"name"`
	Category optionalField[itemcategory.Category] `json:"category"`
	Clock    string                               `json:"clock"`
}

// setItemCategoryHandler assigns a name to a category and answers with the
// stored suggestion, also if a later assignment won.
func setItemCategoryHandler(categories ItemCategoryService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, groupID, ok := actorAndGroupFrom(w, r)
		if !ok {
			return
		}
		var req setItemCategoryRequest
		if !decodeBody(w, r, &req) {
			return
		}
		if !req.Category.set {
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return
		}
		// The clock is required, unlike in createItemHandler: no older client
		// exists that sends none.
		clock, err := item.ParseHLC(req.Clock)
		if err != nil {
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return
		}

		stored, err := categories.Set(r.Context(), actor, groupID, itemcategory.Assignment{
			Name:     req.Name,
			Category: req.Category.value,
			Clock:    clock,
		})
		if err != nil {
			writeItemCategoryError(w, "set item category", err)
			return
		}
		writeJSON(w, http.StatusOK, newItemSuggestionResponse(stored))
	}
}

// writeItemCategoryError maps a domain error to its status and error code.
// Errors it does not know are logged and answered with 500.
func writeItemCategoryError(w http.ResponseWriter, op string, err error) {
	switch {
	case errors.Is(err, itemcategory.ErrGroupNotFound):
		writeError(w, http.StatusNotFound, apigen.ErrorCodeGroupNotFound)
	case errors.Is(err, item.ErrInvalidName):
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeItemNameInvalid)
	case errors.Is(err, itemcategory.ErrInvalidCategory):
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeItemCategoryInvalid)
	default:
		slog.Error("item categories: "+op, "error", err)
		writeError(w, http.StatusInternalServerError, apigen.ErrorCodeInternal)
	}
}
