package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"github.com/google/uuid"

	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/suggestion"
)

const (
	groupSuggestionsPath = groupPath + "/suggestions"
	groupSuggestionPath  = groupSuggestionsPath + "/{suggestionId}"
)

// SuggestionService is everything the handlers need from household item
// suggestions. *suggestion.Service satisfies it; tests use a fake.
type SuggestionService interface {
	ListForGroup(ctx context.Context, actor, groupID uuid.UUID) ([]suggestion.Suggestion, error)
	Delete(ctx context.Context, actor, groupID, suggestionID uuid.UUID) error
}

func newItemSuggestionResponse(s suggestion.Suggestion) apigen.ItemSuggestion {
	var unit *apigen.Unit
	if s.Unit != nil {
		u := apigen.Unit(*s.Unit)
		unit = &u
	}
	var category *apigen.ItemCategory
	if s.Category != nil {
		c := apigen.ItemCategory(*s.Category)
		category = &c
	}
	return apigen.ItemSuggestion{
		ID:            s.ID,
		Name:          s.Name,
		Quantity:      s.Quantity,
		Unit:          unit,
		UseCount:      s.UseCount,
		LastUsedAt:    s.LastUsedAt.UTC(),
		Category:      category,
		CategoryClock: s.CategoryClock,
	}
}

// listGroupSuggestionsHandler returns the autocomplete entries of the group,
// most recently used first (see suggestion.Service.ListForGroup).
func listGroupSuggestionsHandler(suggestions SuggestionService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, groupID, ok := actorAndGroupFrom(w, r)
		if !ok {
			return
		}

		items, err := suggestions.ListForGroup(r.Context(), actor, groupID)
		if err != nil {
			writeSuggestionError(w, "list group suggestions", err)
			return
		}

		// make instead of a nil slice, so "no suggestions" is [] and not null.
		resp := apigen.ItemSuggestionList{
			Suggestions: make([]apigen.ItemSuggestion, len(items)),
		}
		for i, s := range items {
			resp.Suggestions[i] = newItemSuggestionResponse(s)
		}
		writeJSON(w, http.StatusOK, resp)
	}
}

// deleteGroupSuggestionHandler forgets a single suggestion from the group's
// history. Idempotent: deleting an unknown ID answers 204.
func deleteGroupSuggestionHandler(suggestions SuggestionService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, groupID, ok := actorAndGroupFrom(w, r)
		if !ok {
			return
		}
		suggestionID, ok := pathUUID(w, r, "suggestionId")
		if !ok {
			return
		}

		if err := suggestions.Delete(r.Context(), actor, groupID, suggestionID); err != nil {
			writeSuggestionError(w, "delete group suggestion", err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func writeSuggestionError(w http.ResponseWriter, op string, err error) {
	switch {
	case errors.Is(err, suggestion.ErrGroupNotFound):
		writeError(w, http.StatusNotFound, apigen.ErrorCodeGroupNotFound)
	default:
		slog.Error("suggestions: "+op, "error", err)
		writeError(w, http.StatusInternalServerError, apigen.ErrorCodeInternal)
	}
}
