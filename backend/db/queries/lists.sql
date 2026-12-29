-- name: CreateList :one
INSERT INTO lists (group_id, name, icon)
VALUES ($1, $2, $3)
RETURNING *;

-- name: GetList :one
SELECT * FROM lists
WHERE id = $1;

-- name: LockList :one
-- Keeps a list from being deleted until the transaction ends; no row if it
-- is gone or in another group. FOR KEY SHARE as in KeepGroup, which has to
-- come first.
SELECT id FROM lists
WHERE id = $1 AND group_id = $2
FOR KEY SHARE;

-- name: LockListForDeletion :one
-- Locks the list before its items, so no other transaction can add one while
-- they are being locked; no row if it is gone. KeepGroup has to come first.
SELECT id FROM lists
WHERE id = $1
FOR UPDATE;

-- name: LockListsOfAccount :exec
-- Before an account is deleted: keeps the lists whose activity names the user,
-- because deleting a list deletes these entries. FOR KEY SHARE as in LockList.
-- Whoever deletes a list waits for its group already (KeepGroup); with this
-- lock, the entries of a list are safe without relying on that. The groups
-- have to be locked before (LockGroupsOfAccount).
SELECT id FROM lists
WHERE id = ANY(ARRAY(
    SELECT a.list_id FROM activity_entries a WHERE a.actor_id = sqlc.arg(user_id)::uuid
))
ORDER BY id
FOR KEY SHARE;

-- name: CountListsForGroup :one
-- All of the group's lists, archived ones included.
SELECT count(*) FROM lists
WHERE group_id = $1;

-- name: ListListsForGroup :many
-- Oldest first, so the order does not jump when a list is renamed.
-- Archived lists only come along if the caller asks for them.
SELECT * FROM lists
WHERE group_id = $1
  AND (archived_at IS NULL OR sqlc.arg(include_archived)::boolean)
ORDER BY created_at, id;

-- name: UpdateList :one
-- Every change draws a new server_seq, so clients that ask "what changed
-- since N?" see it (docs/data-model.md).
UPDATE lists
SET name       = $2,
    icon       = $3,
    updated_at = now(),
    server_seq = nextval('change_seq')
WHERE id = $1
RETURNING *;

-- name: SetListArchived :one
-- Only updates when the archive state actually changes, so concurrent
-- duplicate requests do not draw a new server_seq or record a second activity
-- entry. Returns pgx.ErrNoRows if the list does not exist or is already in the
-- wanted state.
UPDATE lists
SET archived_at = CASE WHEN sqlc.arg(archived)::boolean THEN now() ELSE NULL END,
    updated_at  = now(),
    server_seq  = nextval('change_seq')
WHERE id = sqlc.arg(id)
  AND (archived_at IS NULL) = sqlc.arg(archived)::boolean
RETURNING *;

-- name: DeleteList :one
-- The items go with the list (ON DELETE CASCADE). Returning the deleted
-- list's name ensures listDeleted records the latest name even after a
-- concurrent rename.
DELETE FROM lists
WHERE id = $1
RETURNING name;
