package httpapi

import (
	"errors"
	"log/slog"
	"net/http"

	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/user"
)

const displayNamePath = mePath + "/display-name"

// setDisplayNameHandler gives the logged-in user a display name of their own
// (ADR 0015). It must run behind requireUser.
func setDisplayNameHandler(users UserDisplayNameSetter) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID, ok := meUserID(w, r)
		if !ok {
			return
		}

		var req apigen.SetDisplayNameRequest
		if !decodeBody(w, r, &req) {
			return
		}

		u, err := users.SetDisplayName(r.Context(), userID, req.DisplayName)
		writeDisplayNameResult(w, "set display name", u, err)
	}
}

// resetDisplayNameHandler goes back to the name from Google. It must run
// behind requireUser.
func resetDisplayNameHandler(users UserDisplayNameSetter) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID, ok := meUserID(w, r)
		if !ok {
			return
		}

		u, err := users.ResetDisplayName(r.Context(), userID)
		writeDisplayNameResult(w, "reset display name", u, err)
	}
}

// writeDisplayNameResult answers with the updated user or maps the error.
// A missing user means it was deleted during the request: without a user
// nobody is logged in.
func writeDisplayNameResult(w http.ResponseWriter, op string, u user.User, err error) {
	switch {
	case errors.Is(err, user.ErrInvalidDisplayName):
		writeError(w, http.StatusBadRequest, apigen.ErrorCodeDisplayNameInvalid)
	case errors.Is(err, user.ErrNotFound):
		writeError(w, http.StatusUnauthorized, apigen.ErrorCodeUnauthenticated)
	case err != nil:
		slog.Error("me: "+op, "error", err)
		writeError(w, http.StatusInternalServerError, apigen.ErrorCodeInternal)
	default:
		writeJSON(w, http.StatusOK, newMeResponse(u))
	}
}
