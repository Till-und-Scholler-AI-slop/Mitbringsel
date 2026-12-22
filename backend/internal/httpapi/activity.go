package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/google/uuid"

	"tuolino/internal/activity"
	"tuolino/internal/httpapi/apigen"
)

const groupActivityPath = groupPath + "/activity"

// ActivityService is everything the handlers need from household activity.
// *activity.Service satisfies it; tests use a fake.
type ActivityService interface {
	ListForGroup(ctx context.Context, actor, groupID uuid.UUID, before string, limit int) (activity.Page, error)
}

func newActivityEntryResponse(e activity.Entry) apigen.ActivityEntry {
	return apigen.ActivityEntry{
		ID:             e.ID,
		GroupID:        e.GroupID,
		ListID:         e.ListID,
		ActorID:        e.ActorID,
		ActorName:      nullIfEmpty(e.ActorName),
		ActorAvatarURL: nullIfEmpty(e.ActorAvatarURL),
		Kind:           apigen.ActivityKind(e.Kind),
		ItemName:       e.ItemName,
		ListName:       e.ListName,
		Detail:         newActivityDetailResponse(e.Detail),
		CreatedAt:      e.CreatedAt.UTC(),
	}
}

func newActivityDetailResponse(d *activity.Detail) *apigen.ActivityDetail {
	if d == nil {
		return nil
	}
	out := &apigen.ActivityDetail{
		Name:       d.Name,
		Quantity:   d.Quantity,
		Note:       d.Note,
		FromListID: d.FromListID,
		FromName:   d.FromName,
		Count:      d.Count,
		RecipeID:   d.RecipeID,
		RecipeName: d.RecipeName,
	}
	if len(d.Fields) > 0 {
		fields := make([]apigen.ActivityChangedField, len(d.Fields))
		for i, f := range d.Fields {
			fields[i] = apigen.ActivityChangedField(f)
		}
		out.Fields = &fields
	}
	if d.Unit != nil {
		u := apigen.Unit(*d.Unit)
		out.Unit = &u
	}
	return out
}

// listGroupActivityHandler returns one page of household activity, newest
// first, paged with optional before and limit query parameters.
func listGroupActivityHandler(activities ActivityService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		actor, groupID, ok := actorAndGroupFrom(w, r)
		if !ok {
			return
		}

		q := r.URL.Query()
		before := ""
		if q.Has("before") {
			before = q.Get("before")
			if before == "" {
				writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
				return
			}
		}

		limit := 0
		if q.Has("limit") {
			n, err := strconv.Atoi(q.Get("limit"))
			if err != nil || n < 1 || n > activity.MaxLimit {
				writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
				return
			}
			limit = n
		}

		page, err := activities.ListForGroup(r.Context(), actor, groupID, before, limit)
		if err != nil {
			writeActivityError(w, "list group activity", err)
			return
		}

		// make instead of a nil slice, so "no activity" is [] and not null.
		resp := apigen.ActivityList{
			Entries:    make([]apigen.ActivityEntry, len(page.Entries)),
			NextCursor: nullIfEmpty(page.NextCursor),
		}
		for i, e := range page.Entries {
			resp.Entries[i] = newActivityEntryResponse(e)
		}
		writeJSON(w, http.StatusOK, resp)
	}
}

func writeActivityError(w http.ResponseWriter, op string, err error) {
	switch {
	case errors.Is(err, activity.ErrGroupNotFound):
		writeError(w, http.StatusNotFound, apigen.ErrorCodeGroupNotFound)
	case errors.Is(err, activity.ErrInvalidCursor), errors.Is(err, activity.ErrInvalidLimit):
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
	default:
		slog.Error("activity: "+op, "error", err)
		writeError(w, http.StatusInternalServerError, apigen.ErrorCodeInternal)
	}
}
