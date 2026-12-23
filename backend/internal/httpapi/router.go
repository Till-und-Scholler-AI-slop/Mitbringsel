// Package httpapi contains routing, handlers and the JSON error format.
package httpapi

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/config"
	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/realtime"
	"tuolino/internal/user"
)

// Requests per minute and key (see newLimiter). Generous for real people:
// a visitor opens an invite link a few times, not dozens.
const (
	loginRateLimit   = 10
	previewRateLimit = 30
	acceptRateLimit  = 10
	// A client that lost its connection retries with a growing pause, so
	// even a bad network stays far below this.
	wsUpgradeRateLimit = 30
	// Create, replace and delete of recipes, saving and unsaving them, and
	// cropping and removing their images together. An editor saves on
	// request, not on every keystroke, and saving is one tap, so a person
	// stays far below this; a script that writes in a loop does not.
	recipeWriteRateLimit = 30
	// Uploads of recipe images (contract of putRecipeImage). Each one is up
	// to 2 MiB and is decoded to check it. A copied recipe that takes its
	// image along counts here too.
	recipeImageUploadRateLimit = 10
	// "Auf die Liste" is one tap per recipe, so even planning a whole week
	// stays below this. A batch writes up to 100 items in one transaction.
	itemsBatchRateLimit = 30
)

// UserGetter loads a user by ID. *user.Service satisfies it; tests use a
// fake.
type UserGetter interface {
	Get(ctx context.Context, id uuid.UUID) (user.User, error)
}

// UserPreferencesUpdater updates a user's UI preferences. *user.Service
// satisfies it; tests use a fake.
type UserPreferencesUpdater interface {
	UpdatePreferences(ctx context.Context, id uuid.UUID, upd user.PreferencesUpdate) (user.User, error)
}

// UserDisplayNameSetter sets or resets a user's own display name.
// *user.Service satisfies it; tests use a fake.
type UserDisplayNameSetter interface {
	SetDisplayName(ctx context.Context, id uuid.UUID, name string) (user.User, error)
	ResetDisplayName(ctx context.Context, id uuid.UUID) (user.User, error)
}

// UserService is everything the handlers need from users. Embedding
// UserGetter and UserPreferencesUpdater adds their methods to this interface,
// so handlers that only need one capability can ask for the smaller interface.
type UserService interface {
	UserGetter
	UserPreferencesUpdater
	UserDisplayNameSetter
	SignIn(ctx context.Context, identity user.Identity) (user.User, error)
}

// Deps holds everything the handlers need. A struct with named fields stays
// readable as more domains are added, where a long parameter list would
// make it easy to swap two arguments of the same type.
type Deps struct {
	// Env selects the session cookie and whether the dev login exists.
	Env         config.Env
	DB          Pinger
	Sessions    SessionManager
	Users       UserService
	Accounts    AccountService
	Groups      GroupService
	Invites     InviteService
	Lists       ListService
	Items       ItemService
	Activities  ActivityService
	Suggestions SuggestionService
	Categories  ItemCategoryService
	Recipes     RecipeService
	// RecipeImages stores and serves the images of recipes.
	RecipeImages RecipeImageService
	// ItemClock stamps the item changes that arrive over REST.
	ItemClock ItemClock
	// Hub holds the live connections of /api/v1/ws.
	Hub *realtime.Hub
	// WSHandlers tracks active WebSocket handlers so server shutdown can wait
	// until they have written their close frames. Optional; nil skips tracking.
	WSHandlers *sync.WaitGroup
	// PublicBaseURL is where browsers reach the app. Live connections are
	// only accepted from pages of its host.
	PublicBaseURL string
	// Google is nil if the Google login is not configured, which only
	// development allows; its routes then answer 404.
	Google GoogleLogin
}

// router wraps http.ServeMux and remembers which methods each path pattern
// allows.
// The mux answers unknown paths and wrong methods with plain text; knowing
// the allowed methods lets us answer both in our JSON error format instead.
type router struct {
	mux     *http.ServeMux
	methods map[string][]string
}

// NewRouter builds the HTTP handler with all API routes registered.
func NewRouter(deps Deps) http.Handler {
	return newRouter(deps, defaultWSConfig)
}

// newRouter is NewRouter with the durations of the live connection
// as a parameter, so tests do not have to wait for the real ones.
func newRouter(deps Deps, ws wsConfig) http.Handler {
	r := &router{
		mux:     http.NewServeMux(),
		methods: make(map[string][]string),
	}

	// protect puts requireUser in front of a handler: only requests with a
	// valid session reach it.
	protect := requireUser(deps.Sessions, deps.Env)

	// One limiter per kind of route. The state lives in memory, which is
	// enough for one backend instance per environment. The routes below that
	// are open to everyone are limited by address; accepting an invite by
	// user, because it needs a login anyway. The Google login routes are
	// opened by navigation, so they send the browser to the login page
	// instead of answering 429 JSON.
	loginLimit := rateLimitWith(newLimiter(loginRateLimit, time.Minute, time.Now), ipKey(deps.Env), rejectLoginRateLimited)
	previewLimit := rateLimit(newLimiter(previewRateLimit, time.Minute, time.Now), ipKey(deps.Env))
	acceptLimit := rateLimit(newLimiter(acceptRateLimit, time.Minute, time.Now), userKey(deps.Env))
	// Besides the limit on open connections in the hub: this one stops a
	// client that reconnects in a loop.
	wsLimit := rateLimit(newLimiter(wsUpgradeRateLimit, time.Minute, time.Now), userKey(deps.Env))
	// One limiter for all recipe writes: each route gets a closure that
	// holds the same *limiter, so their requests count together.
	recipeWriteLimit := rateLimit(newLimiter(recipeWriteRateLimit, time.Minute, time.Now), userKey(deps.Env))
	imageUploadLimit := rateLimit(newLimiter(recipeImageUploadRateLimit, time.Minute, time.Now), userKey(deps.Env))
	batchLimit := rateLimit(newLimiter(itemsBatchRateLimit, time.Minute, time.Now), userKey(deps.Env))

	r.handle(http.MethodGet, HealthPath, healthHandler(deps.DB))
	r.handle(http.MethodGet, mePath, protect(meHandler(deps.Users)))
	r.handle(http.MethodPatch, mePath, protect(updateMeHandler(deps.Users)))
	r.handle(http.MethodDelete, mePath, protect(deleteMeHandler(deps.Accounts, deps.Env)))
	r.handle(http.MethodPut, displayNamePath, protect(setDisplayNameHandler(deps.Users)))
	r.handle(http.MethodDelete, displayNamePath, protect(resetDisplayNameHandler(deps.Users)))
	r.handle(http.MethodGet, deletionPreviewPath, protect(deletionPreviewHandler(deps.Accounts)))
	r.handle(http.MethodGet, groupsPath, protect(listGroupsHandler(deps.Groups)))
	r.handle(http.MethodPost, groupsPath, protect(createGroupHandler(deps.Groups)))
	r.handle(http.MethodGet, groupPath, protect(getGroupHandler(deps.Groups)))
	r.handle(http.MethodPatch, groupPath, protect(updateGroupHandler(deps.Groups)))
	r.handle(http.MethodDelete, groupPath, protect(deleteGroupHandler(deps.Groups)))
	r.handle(http.MethodDelete, memberPath, protect(removeMemberHandler(deps.Groups)))
	r.handle(http.MethodPut, memberRolePath, protect(setMemberRoleHandler(deps.Groups)))
	r.handle(http.MethodGet, groupInvitesPath, protect(listInvitesHandler(deps.Invites)))
	r.handle(http.MethodPost, groupInvitesPath, protect(createInviteHandler(deps.Invites)))
	r.handle(http.MethodDelete, groupInvitePath, protect(revokeInviteHandler(deps.Invites)))
	r.handle(http.MethodGet, groupListsPath, protect(listListsHandler(deps.Lists)))
	r.handle(http.MethodPost, groupListsPath, protect(createListHandler(deps.Lists)))
	r.handle(http.MethodGet, listPath, protect(getListHandler(deps.Lists)))
	r.handle(http.MethodPatch, listPath, protect(updateListHandler(deps.Lists)))
	r.handle(http.MethodDelete, listPath, protect(deleteListHandler(deps.Lists)))
	r.handle(http.MethodPut, listArchivedPath, protect(setListArchivedHandler(deps.Lists)))
	r.handle(http.MethodGet, groupItemsPath, protect(groupItemsHandler(deps.Items)))
	r.handle(http.MethodGet, groupActivityPath, protect(listGroupActivityHandler(deps.Activities)))
	r.handle(http.MethodGet, groupSuggestionsPath, protect(listGroupSuggestionsHandler(deps.Suggestions)))
	r.handle(http.MethodDelete, groupSuggestionPath, protect(deleteGroupSuggestionHandler(deps.Suggestions)))
	// Not rate limited, like changing items: the outbox of the client sends in
	// order, so a 429 here would hold up the item changes behind it.
	r.handle(http.MethodPut, groupItemCategoriesPath, protect(setItemCategoryHandler(deps.Categories)))
	r.handle(http.MethodGet, listItemsPath, protect(listItemsHandler(deps.Items)))
	r.handle(http.MethodPost, listItemsPath, protect(createItemHandler(deps.Items, deps.ItemClock)))
	r.handle(http.MethodPost, removeCheckedPath, protect(removeCheckedItemsHandler(deps.Items)))
	// The limit comes after requireUser because it counts per user. The
	// outbox of the client waits as long as Retry-After says.
	r.handle(http.MethodPost, itemsBatchPath, protect(batchLimit(addItemsBatchHandler(deps.Items))))
	r.handle(http.MethodGet, itemPath, protect(getItemHandler(deps.Items)))
	r.handle(http.MethodPatch, itemPath, protect(updateItemHandler(deps.Items, deps.ItemClock)))
	r.handle(http.MethodDelete, itemPath, protect(deleteItemHandler(deps.Items)))
	r.handle(http.MethodPost, inviteAcceptPath, protect(acceptLimit(acceptInviteHandler(deps.Invites))))
	// The origin is checked before the session, so a page of another site
	// learns nothing about whether the visitor is logged in. The limit comes
	// after requireUser because it counts per user.
	r.handle(http.MethodGet, wsPath, requireOrigin(deps.PublicBaseURL)(protect(wsLimit(
		wsHandler(deps.Hub, deps.Groups, deps.PublicBaseURL, newWSHandlers(), ws, deps.WSHandlers)))))
	// Not behind requireUser: the page behind an invite link shows the
	// invitation before the visitor has signed in. The token is the secret.
	r.handle(http.MethodGet, invitePath, previewLimit(previewInviteHandler(deps.Invites)))
	// Not behind requireUser: logging out must work with an expired
	// session, too.
	r.handle(http.MethodPost, logoutPath, logoutHandler(deps.Sessions, deps.Env))

	if deps.Google != nil {
		r.handle(http.MethodGet, googleLoginPath, loginLimit(googleLoginHandler(deps.Google, deps.Env)))
		r.handle(http.MethodGet, GoogleCallbackPath, loginLimit(googleCallbackHandler(deps.Google, deps.Users, deps.Sessions, deps.Env)))
	}

	// The limit comes after requireUser because it counts per user; reading
	// is not limited.
	r.handle(http.MethodPost, recipesPath, protect(recipeWriteLimit(createRecipeHandler(deps.Recipes, imageUploadLimit))))
	r.handle(http.MethodGet, recipePath, protect(getRecipeHandler(deps.Recipes)))
	r.handle(http.MethodPut, recipePath, protect(recipeWriteLimit(replaceRecipeHandler(deps.Recipes))))
	r.handle(http.MethodDelete, recipePath, protect(recipeWriteLimit(deleteRecipeHandler(deps.Recipes))))
	r.handle(http.MethodGet, recipesPath, protect(getRecipesHandler(deps.Recipes)))
	r.handle(http.MethodGet, myRecipesPath, protect(listMyRecipesHandler(deps.Recipes)))
	r.handle(http.MethodPut, recipeSavePath, protect(recipeWriteLimit(saveRecipeHandler(deps.Recipes))))
	r.handle(http.MethodDelete, recipeSavePath, protect(recipeWriteLimit(unsaveRecipeHandler(deps.Recipes))))

	// Uploads have a limit of their own; crop and remove are small and count
	// with the other writes.
	r.handle(http.MethodPut, recipeImagePath, protect(imageUploadLimit(putRecipeImageHandler(deps.RecipeImages, imageUploadTimeout))))
	r.handle(http.MethodDelete, recipeImagePath, protect(recipeWriteLimit(deleteRecipeImageHandler(deps.RecipeImages))))
	r.handle(http.MethodPut, recipeImageCropPath, protect(recipeWriteLimit(setRecipeImageCropHandler(deps.RecipeImages))))
	r.handle(http.MethodGet, recipeImageFilePath, protect(getRecipeImageHandler(deps.RecipeImages)))

	// Outside development the route does not exist at all and answers 404
	// like any unknown path, instead of being registered and then refused.
	if deps.Env == config.EnvDevelopment {
		r.handle(http.MethodPost, devLoginPath, devLoginHandler(deps.Users, deps.Sessions, deps.Env))
	}

	// "/" matches everything no other pattern matched.
	r.mux.HandleFunc("/", r.fallback)

	// CSRF protection around the whole router, so a new route cannot forget
	// it. It rejects state-changing methods (POST, PUT, DELETE, ...) sent
	// from another site; GET, HEAD and OPTIONS always pass.
	csrf := http.NewCrossOriginProtection()
	csrf.SetDenyHandler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusForbidden, apigen.ErrorCodeCrossOrigin)
	}))
	return csrf.Handler(r.mux)
}

func (r *router) handle(method, path string, h http.HandlerFunc) {
	r.mux.HandleFunc(method+" "+path, h)
	r.methods[path] = append(r.methods[path], method)
}

func (r *router) fallback(w http.ResponseWriter, req *http.Request) {
	for pattern, allowed := range r.methods {
		if matchesPattern(pattern, req.URL.Path) {
			w.Header().Set("Allow", strings.Join(allowed, ", "))
			writeError(w, http.StatusMethodNotAllowed, apigen.ErrorCodeMethodNotAllowed)
			return
		}
	}
	writeError(w, http.StatusNotFound, apigen.ErrorCodeNotFound)
}

// matchesPattern reports whether path fits a route pattern whose wildcards
// look like {groupId}. A wildcard matches exactly one non-empty segment, as
// in http.ServeMux; the mux itself cannot tell us this, because our "/"
// fallback matches every method.
func matchesPattern(pattern, path string) bool {
	patternParts := strings.Split(pattern, "/")
	pathParts := strings.Split(path, "/")
	if len(patternParts) != len(pathParts) {
		return false
	}
	for i, part := range patternParts {
		isWildcard := strings.HasPrefix(part, "{") && strings.HasSuffix(part, "}")
		if isWildcard && pathParts[i] != "" {
			continue
		}
		if part != pathParts[i] {
			return false
		}
	}
	return true
}
