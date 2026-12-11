-- name: UpsertUserByGoogleSub :one
-- Creates the user on first sign-in, otherwise refreshes the profile data
-- Google sends. locale and theme are user settings and stay untouched.
-- display_name is only replaced if the login came with a name (name_given);
-- otherwise display_name is just the fallback for a new user.
INSERT INTO users (google_sub, email, display_name, avatar_url)
VALUES (
    sqlc.arg(google_sub),
    sqlc.arg(email),
    sqlc.arg(display_name),
    sqlc.arg(avatar_url)
)
ON CONFLICT (google_sub) DO UPDATE
SET email        = EXCLUDED.email,
    display_name = CASE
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

-- name: LockUser :one
-- Serialises two deletions of the same account (two tabs). No row: the user
-- is gone already.
SELECT id FROM users
WHERE id = $1
FOR UPDATE;

-- name: DeleteUser :execrows
-- Sessions and memberships go with the user (ON DELETE CASCADE); authors in
-- groups, invites, items and activity become NULL (ON DELETE SET NULL).
DELETE FROM users
WHERE id = $1;
