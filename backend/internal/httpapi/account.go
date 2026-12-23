package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"github.com/google/uuid"

	"tuolino/internal/account"
	"tuolino/internal/config"
	"tuolino/internal/httpapi/apigen"
)

const deletionPreviewPath = "/api/v1/me/deletion-preview"

// maxDeleteMeBodyBytes bounds the request body of DELETE /me. A user owns at
// most group.MaxOwnedGroups groups, so the real body is a few hundred bytes.
const maxDeleteMeBodyBytes = 16 << 10 // 16 KiB

// AccountService previews and carries out the deletion of an account.
// *account.Service satisfies it; tests use a fake.
type AccountService interface {
	Preview(ctx context.Context, userID uuid.UUID) (account.Preview, error)
	Delete(ctx context.Context, userID uuid.UUID, req account.Request) error
}

// newAccountDeletionPreview translates the domain preview into the
// AccountDeletionPreview schema. The slices are never nil, so empty ones are
// written as [].
func newAccountDeletionPreview(p account.Preview) apigen.AccountDeletionPreview {
	out := apigen.AccountDeletionPreview{
		Transfers: make([]apigen.DeletionTransfer, len(p.Transfers)),
		Deletions: make([]apigen.DeletionGroup, len(p.Deletions)),
		Leaves:    make([]apigen.DeletionLeave, len(p.Leaves)),
	}
	for i, t := range p.Transfers {
		out.Transfers[i] = apigen.DeletionTransfer{
			GroupID:              t.Group.ID,
			GroupName:            t.Group.Name,
			ListCount:            t.ListCount,
			Members:              newMemberResponses(t.Members),
			SuggestedSuccessorID: t.Suggested,
		}
	}
	for i, g := range p.Deletions {
		out.Deletions[i] = apigen.DeletionGroup{GroupID: g.Group.ID, GroupName: g.Group.Name, ListCount: g.ListCount}
	}
	for i, l := range p.Leaves {
		out.Leaves[i] = apigen.DeletionLeave{GroupID: l.Group.ID, GroupName: l.Group.Name, Role: apigen.Role(l.Role)}
	}
	return out
}

// deletionPreviewHandler shows what deleting the account would do. It must
// run behind requireUser.
func deletionPreviewHandler(accounts AccountService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID, ok := meUserID(w, r)
		if !ok {
			return
		}

		preview, err := accounts.Preview(r.Context(), userID)
		if err != nil {
			slog.Error("account: preview deletion", "error", err)
			writeError(w, http.StatusInternalServerError, apigen.ErrorCodeInternal)
			return
		}
		writeJSON(w, http.StatusOK, newAccountDeletionPreview(preview))
	}
}

// deleteMeHandler deletes the logged-in user's account. It must run behind
// requireUser.
func deleteMeHandler(accounts AccountService, env config.Env) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID, ok := meUserID(w, r)
		if !ok {
			return
		}

		var body apigen.DeleteMeRequest
		if !decodeBodyMax(w, r, &body, maxDeleteMeBodyBytes) {
			return
		}

		// A missing or null array arrives as nil and counts as empty: the
		// service compares the request with the real groups either way.
		req := account.Request{
			Successors:     make([]account.Successor, len(body.Successors)),
			DeleteGroupIDs: body.DeleteGroupIds,
		}
		for i, s := range body.Successors {
			req.Successors[i] = account.Successor{GroupID: s.GroupID, UserID: s.UserID}
		}

		err := accounts.Delete(r.Context(), userID, req)
		switch {
		case errors.Is(err, account.ErrInvalidRequest):
			writeError(w, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
			return
		case errors.Is(err, account.ErrOutdated):
			writeError(w, http.StatusConflict, apigen.ErrorCodeAccountDeletionOutdated)
			return
		// The user is gone already (a second tab was faster), so there is
		// nobody logged in any more.
		case errors.Is(err, account.ErrNotFound):
			writeError(w, http.StatusUnauthorized, apigen.ErrorCodeUnauthenticated)
			return
		case err != nil:
			slog.Error("account: delete", "error", err)
			writeError(w, http.StatusInternalServerError, apigen.ErrorCodeInternal)
			return
		}

		// The sessions are deleted with the user; the cookie would only
		// point at nothing. requireUser may have set a renewed session
		// cookie before: drop it, so the deleted token is not sent again.
		// This route sets no other cookie.
		w.Header().Del("Set-Cookie")
		clearSessionCookie(w, env)
		clearBrowserCache(w)
		w.WriteHeader(http.StatusNoContent)
	}
}
