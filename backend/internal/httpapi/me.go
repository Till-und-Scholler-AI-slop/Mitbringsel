package httpapi

import (
	"errors"
	"log/slog"
	"net/http"

	"github.com/google/uuid"

	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/user"
)

const mePath = "/api/v1/me"

// newMeResponse translates the domain user into the Me schema of the API
// contract. The response type comes from api/openapi.yaml instead of
// user.User with JSON tags, so a new field in the domain does not show up
// in responses unnoticed. Every answer with the profile carries the
// features, because the client replaces its stored profile with each one.
func newMeResponse(u user.User) apigen.Me {
	resp := apigen.Me{
		ID:             u.ID,
		Email:          u.Email,
		DisplayName:    u.DisplayName,
		DisplayNameSet: u.DisplayNameSet,
		Locale:         apigen.Locale(u.Locale),
		Theme:          apigen.Theme(u.Theme),
		PreferencesSet: u.PreferencesSet,
		// Recipes are released everywhere (#285). The flag stays in the
		// contract because clients from before the release only show
		// recipes when it is true.
		Features: apigen.Features{Recipes: true},
	}
	// A nil pointer is written as null, which the contract uses for "no
	// avatar".
	if u.AvatarURL != "" {
		resp.AvatarURL = &u.AvatarURL
	}
	return resp
}

// meHandler returns the logged-in user. It must run behind requireUser.
func meHandler(users UserGetter) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID, ok := meUserID(w, r)
		if !ok {
			return
		}

		u, err := users.Get(r.Context(), userID)
		// Sessions are deleted together with their user, so this only
		// happens if the user is deleted during the request. Without a
		// user there is nobody logged in.
		if errors.Is(err, user.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, apigen.ErrorCodeUnauthenticated)
			return
		}
		if err != nil {
			slog.Error("me: get user", "error", err)
			writeError(w, http.StatusInternalServerError, apigen.ErrorCodeInternal)
			return
		}

		writeJSON(w, http.StatusOK, newMeResponse(u))
	}
}

// updateMeHandler saves the logged-in user's preferences. It must run behind
// requireUser.
func updateMeHandler(users UserPreferencesUpdater) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID, ok := meUserID(w, r)
		if !ok {
			return
		}

		var req apigen.UpdateMeRequest
		if !decodeBody(w, r, &req) {
			return
		}

		var upd user.PreferencesUpdate
		if req.Locale != nil {
			l := user.Locale(*req.Locale)
			upd.Locale = &l
		}
		if req.Theme != nil {
			t := user.Theme(*req.Theme)
			upd.Theme = &t
		}

		u, err := users.UpdatePreferences(r.Context(), userID, upd)
		switch {
		case errors.Is(err, user.ErrInvalidPreferences):
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return
		case errors.Is(err, user.ErrNotFound):
			writeError(w, http.StatusUnauthorized, apigen.ErrorCodeUnauthenticated)
			return
		case err != nil:
			slog.Error("me: update preferences", "error", err)
			writeError(w, http.StatusInternalServerError, apigen.ErrorCodeInternal)
			return
		}

		writeJSON(w, http.StatusOK, newMeResponse(u))
	}
}

// meUserID returns the user from requireUser; if it is missing it answers 500
// and returns false.
func meUserID(w http.ResponseWriter, r *http.Request) (uuid.UUID, bool) {
	userID, ok := userIDFrom(r.Context())
	if !ok {
		slog.Error("me: no user in request context, route is missing requireUser")
		writeError(w, http.StatusInternalServerError, apigen.ErrorCodeInternal)
	}
	return userID, ok
}
