-- name: CreateItem :one
-- The id comes from the client. A second insert of the same id (a request
-- sent again after a lost answer) inserts nothing and returns no row, which
-- the caller tells apart from success. If the first insert is still running
-- in another transaction, this one waits for it to end.
INSERT INTO items (id, list_id, name, quantity, unit, note, created_by, updated_by, field_clocks, sort_key, recipe_id)
VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9, $10)
ON CONFLICT (id) DO NOTHING
RETURNING *;

-- name: GetItem :one
SELECT * FROM items
WHERE id = $1;

-- name: GetItemForUpdate :one
-- Locks the row until the transaction ends. Changes to one item take this
-- lock first, so two of them cannot read the same clocks and overwrite each
-- other: the second waits and then sees the first one's result.
SELECT * FROM items
WHERE id = $1
FOR UPDATE;

-- name: ListItemsInGroup :many
-- Those of the given items that are in any list of the group, tombstones
-- included, without a lock.
SELECT * FROM items
WHERE id = ANY(sqlc.arg(item_ids)::uuid[])
  AND list_id IN (SELECT l.id FROM lists l WHERE l.group_id = sqlc.arg(group_id));

-- name: LockItemsInGroup :many
-- Those of the given items that are in any list of the group, tombstones
-- included, locked in ID order: two batches with the same items wait for
-- each other instead of deadlocking (ADR 0017). Items of other groups are
-- neither returned nor locked.
--
-- ARRAY(...) instead of a join is on purpose. If an item is moved to another
-- list while this waits for its lock, PostgreSQL checks the WHERE again on
-- the new row, but a join would still hold the old list next to it and drop
-- the item. The array has all lists of the group, so the item stays.
SELECT * FROM items
WHERE id = ANY(sqlc.arg(item_ids)::uuid[])
  AND list_id = ANY(ARRAY(SELECT l.id FROM lists l WHERE l.group_id = sqlc.arg(group_id)))
ORDER BY id
FOR UPDATE;

-- name: ListItemsForList :many
-- In the shared order (ADR 0014): by sort key, equal keys by id (the order of
-- uuids is the order of their hex strings, as clients compare them).
-- Deleted items (tombstones) stay out of the normal view.
SELECT * FROM items
WHERE list_id = $1
  AND deleted_at IS NULL
ORDER BY sort_key, id;

-- name: ListItemsForLists :many
-- The same for several lists at once: the active lists of a group, which a
-- client loads in one go to have them offline.
SELECT * FROM items
WHERE list_id = ANY(sqlc.arg(list_ids)::uuid[])
  AND deleted_at IS NULL
ORDER BY sort_key, id;

-- name: MaxItemSortKey :one
-- The largest sort key of a list, or '' for a list without items: a new or
-- moved-in item is appended after it. Checked items count, tombstones do not.
SELECT COALESCE(max(sort_key), '')::text AS max_sort_key FROM items
WHERE list_id = $1
  AND deleted_at IS NULL;

-- name: DeleteItemTombstones :execrows
-- The cleanup job. Removes tombstones deleted before the cutoff for good;
-- items that are not deleted are never touched.
DELETE FROM items
WHERE deleted_at < sqlc.arg(cutoff)::timestamptz;

-- name: ApplyItemUpdate :one
-- Writes only the fields that won the merge: a set_* flag says whether the
-- field is part of the update, so "leave as is" and "set to NULL" differ.
-- A move changes list_id (the caller has checked the target list). The new
-- clocks are merged into field_clocks (|| keeps the other keys).
UPDATE items
SET list_id      = CASE WHEN sqlc.arg(set_list_id)::boolean THEN sqlc.arg(list_id)::uuid ELSE list_id END,
    name         = CASE WHEN sqlc.arg(set_name)::boolean THEN sqlc.arg(name)::text ELSE name END,
    quantity     = CASE WHEN sqlc.arg(set_quantity)::boolean THEN sqlc.narg(quantity)::numeric ELSE quantity END,
    unit         = CASE WHEN sqlc.arg(set_unit)::boolean THEN sqlc.narg(unit)::text ELSE unit END,
    note         = CASE WHEN sqlc.arg(set_note)::boolean THEN sqlc.narg(note)::text ELSE note END,
    checked      = CASE WHEN sqlc.arg(set_checked)::boolean THEN sqlc.arg(checked)::boolean ELSE checked END,
    checked_by   = CASE WHEN sqlc.arg(set_checked)::boolean THEN sqlc.narg(checked_by)::uuid ELSE checked_by END,
    checked_at   = CASE WHEN sqlc.arg(set_checked)::boolean THEN sqlc.narg(checked_at)::timestamptz ELSE checked_at END,
    sort_key     = CASE WHEN sqlc.arg(set_sort_key)::boolean THEN sqlc.arg(sort_key)::text ELSE sort_key END,
    updated_by   = sqlc.narg(updated_by)::uuid,
    updated_at   = sqlc.arg(updated_at)::timestamptz,
    field_clocks = field_clocks || sqlc.arg(clocks)::jsonb,
    server_seq   = nextval('change_seq')
WHERE id = sqlc.arg(id)
RETURNING *;

-- name: MarkItemDeleted :one
-- Tombstone instead of DELETE, so offline devices learn about the deletion.
-- Deleting a deleted item changes nothing, not even server_seq.
UPDATE items
SET deleted_at = COALESCE(deleted_at, now()),
    server_seq = CASE WHEN deleted_at IS NULL THEN nextval('change_seq') ELSE server_seq END
WHERE id = $1
RETURNING *;

-- name: MarkCheckedItemsDeleted :many
-- Tombstones for those of the given items that are still checked and not
-- deleted, in one statement: all or none. Each row draws its own server_seq.
-- The rows are locked in ID order first, so two of these at once cannot
-- deadlock. A row another transaction changes meanwhile is checked again
-- once that one commits: an item unchecked in the meantime stays.
WITH target AS (
    SELECT i.id FROM items i
    WHERE i.list_id = sqlc.arg(list_id)::uuid
      AND i.id = ANY(sqlc.arg(item_ids)::uuid[])
      AND i.checked
      AND i.deleted_at IS NULL
    ORDER BY i.id
    FOR UPDATE
)
UPDATE items
SET deleted_at = now(),
    server_seq = nextval('change_seq')
FROM target
WHERE items.id = target.id
RETURNING items.*;

-- name: ListItemTombstones :many
-- The tombstones among the given items of a list, so a repeated "remove
-- checked" can answer the items an earlier call already deleted.
SELECT * FROM items
WHERE list_id = sqlc.arg(list_id)::uuid
  AND id = ANY(sqlc.arg(item_ids)::uuid[])
  AND deleted_at IS NOT NULL;
