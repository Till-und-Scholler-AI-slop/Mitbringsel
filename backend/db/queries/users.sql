-- name: UpsertUserByGoogleSub :one
-- Creates the user on first sign-in, otherwise refreshes the profile data
-- Google sends. locale and theme are user settings and stay untouched.
-- google_name is what display_name would be without a custom name: it is
-- only replaced if the login came with a name (name_given); otherwise the
-- fallback from the email only names a new user. A custom name
-- (display_name_set) survives every sign-in (ADR 0015). The COALESCE covers
-- users that an older backend created without google_name.
INSERT INTO users (google_sub, email, display_name, google_name, avatar_url)
VALUES (
    sqlc.arg(google_sub),
    sqlc.arg(email),
    sqlc.arg(display_name),
    sqlc.arg(display_name),
    sqlc.arg(avatar_url)
)
ON CONFLICT (google_sub) DO UPDATE
SET email        = EXCLUDED.email,
    google_name  = CASE
                       WHEN sqlc.arg(name_given)::boolean THEN EXCLUDED.google_name
                       ELSE COALESCE(users.google_name, users.display_name)
                   END,
    display_name = CASE
                       WHEN users.display_name_set THEN users.display_name
                       WHEN sqlc.arg(name_given)::boolean THEN EXCLUDED.display_name
                       ELSE users.display_name
                   END,
    avatar_url   = EXCLUDED.avatar_url
RETURNING *;

-- name: GetUserByID :one
SELECT * FROM users
WHERE id = $1;

-- name: UpdateUserPreferences :one
-- Changes only the fields that are given (NULL keeps the stored value) and
-- marks the preferences as saved by the user.
UPDATE users
SET locale          = COALESCE(sqlc.narg(locale), locale),
    theme           = COALESCE(sqlc.narg(theme), theme),
    preferences_set = true
WHERE id = sqlc.arg(id)
RETURNING *;

-- name: SetUserDisplayName :one
-- Saves a name of the user's own choice in Unicode NFC (ADR 0015). The
-- service has validated it already. Before overwriting, a user created by an
-- older backend keeps the provider name in google_name, so a reset can bring
-- it back. preferences_set stays untouched (ADR 0011).
UPDATE users
SET google_name      = COALESCE(google_name, CASE WHEN NOT display_name_set THEN display_name END),
    display_name     = normalize(sqlc.arg(display_name)::text, NFC),
    display_name_set = true
WHERE id = sqlc.arg(id)
RETURNING *;

-- name: ResetUserDisplayName :one
-- Goes back to the provider name. Without a stored google_name (never seen
-- by this backend) the current name stays.
UPDATE users
SET display_name     = COALESCE(google_name, display_name),
    display_name_set = false
WHERE id = $1
RETURNING *;

-- name: LockUser :one
-- Serialises two deletions of the same account (two tabs). No row: the user
-- is gone already.
SELECT id FROM users
WHERE id = $1
FOR UPDATE;

-- name: KeepUser :one
-- Keeps a user from being deleted until the transaction ends; no row if they
-- are gone. FOR KEY SHARE as in KeepGroup. It has to come before KeepGroup,
-- because deleting an account locks the user first and then their groups.
SELECT id FROM users
WHERE id = $1
FOR KEY SHARE;

-- name: DeleteUser :execrows
-- Sessions, memberships and recipe saves go with the user (ON DELETE
-- CASCADE); authors in groups, invites, items and activity become NULL (ON
-- DELETE SET NULL). Items and recipes have been taken care of before, see
-- DetachItemsFromAccount and DeleteRecipesByAuthor.
DELETE FROM users
WHERE id = $1;

-- name: HasUsers :one
-- Whether there is any user at all; false means a new, empty database.
SELECT EXISTS (SELECT 1 FROM users);
