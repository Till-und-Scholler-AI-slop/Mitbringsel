-- name: UpsertItemHistory :exec
-- Records an item creation in the household's history. Normalization runs in
-- Postgres via item_history_key() so the backend needs no extra Unicode
-- dependency. A creation without a quantity keeps the previously remembered
-- quantity and unit (and stores NULL for unit on initial insert as well).
INSERT INTO item_history (group_id, normalized_name, display_name, last_quantity, last_unit, use_count, last_used_at)
VALUES (
    sqlc.arg(group_id),
    item_history_key(sqlc.arg(display_name)::text),
    sqlc.arg(display_name),
    sqlc.narg(last_quantity),
    CASE WHEN sqlc.narg(last_quantity)::numeric IS NULL THEN NULL ELSE sqlc.narg(last_unit) END,
    1,
    sqlc.arg(last_used_at)
)
ON CONFLICT (group_id, normalized_name) DO UPDATE
SET display_name  = EXCLUDED.display_name,
    last_quantity = CASE WHEN EXCLUDED.last_quantity IS NOT NULL THEN EXCLUDED.last_quantity ELSE item_history.last_quantity END,
    last_unit     = CASE WHEN EXCLUDED.last_quantity IS NOT NULL THEN EXCLUDED.last_unit ELSE item_history.last_unit END,
    use_count     = item_history.use_count + 1,
    last_used_at  = GREATEST(item_history.last_used_at, EXCLUDED.last_used_at);

-- name: UpsertItemHistoryUses :exec
-- Counts one use per name for a whole batch of items (ADR 0017), without
-- touching the remembered quantity and unit; a new entry has none. Two
-- things differ from many UpsertItemHistory calls:
--   - ORDER BY: the rows are locked in the order of their keys, so batches
--     with "flour, eggs" and "eggs, flour" cannot deadlock.
--   - GROUP BY: one INSERT ... ON CONFLICT may not touch a row twice, so
--     names with the same key are added up first. The last one is shown.
INSERT INTO item_history (group_id, normalized_name, display_name, use_count, last_used_at)
SELECT sqlc.arg(group_id)::uuid,
       item_history_key(n.name),
       (array_agg(n.name ORDER BY n.position DESC))[1]::text,
       count(*)::integer,
       sqlc.arg(last_used_at)::timestamptz
FROM unnest(sqlc.arg(names)::text[]) WITH ORDINALITY AS n (name, position)
GROUP BY item_history_key(n.name)
ORDER BY item_history_key(n.name)
ON CONFLICT (group_id, normalized_name) DO UPDATE
SET display_name = EXCLUDED.display_name,
    use_count    = item_history.use_count + EXCLUDED.use_count,
    last_used_at = GREATEST(item_history.last_used_at, EXCLUDED.last_used_at);

-- name: UpsertItemHistoryRename :exec
-- Records the new name of a renamed item without counting it as a use: an
-- existing entry keeps use_count, last_quantity and last_unit and only takes
-- the new display_name and a later last_used_at. A new entry starts with
-- use_count 1. The old entry is left untouched (the user can forget it).
INSERT INTO item_history (group_id, normalized_name, display_name, last_quantity, last_unit, use_count, last_used_at)
VALUES (
    sqlc.arg(group_id),
    item_history_key(sqlc.arg(display_name)::text),
    sqlc.arg(display_name),
    sqlc.narg(last_quantity),
    CASE WHEN sqlc.narg(last_quantity)::numeric IS NULL THEN NULL ELSE sqlc.narg(last_unit) END,
    1,
    sqlc.arg(last_used_at)
)
ON CONFLICT (group_id, normalized_name) DO UPDATE
SET display_name = EXCLUDED.display_name,
    last_used_at = GREATEST(item_history.last_used_at, EXCLUDED.last_used_at);

-- name: UpdateItemHistoryQuantity :exec
-- Syncs the remembered quantity and unit when a user edits them on an existing
-- item, without incrementing use_count. Only updates when last_quantity is not
-- NULL so clearing a quantity never erases the remembered one. Does nothing if
-- the history entry was forgotten.
UPDATE item_history
SET last_quantity = sqlc.narg(last_quantity),
    last_unit     = sqlc.narg(last_unit)
WHERE group_id = sqlc.arg(group_id)
  AND normalized_name = item_history_key(sqlc.arg(display_name)::text)
  AND sqlc.narg(last_quantity)::numeric IS NOT NULL;

-- name: ListSuggestionsForGroup :many
-- Most recently used first, capped at max_rows (500). Client-side ranking
-- scores by frequency and recency.
SELECT id, display_name, last_quantity, last_unit, use_count, last_used_at
FROM item_history
WHERE group_id = sqlc.arg(group_id)
ORDER BY last_used_at DESC, id DESC
LIMIT sqlc.arg(max_rows);

-- name: DeleteSuggestion :exec
-- Forgets a single suggestion of the household. Idempotent: deleting an
-- unknown or already deleted id changes nothing.
DELETE FROM item_history
WHERE id = sqlc.arg(id)
  AND group_id = sqlc.arg(group_id);
