-- name: CreateActivityEntry :one
-- A CTE so the insert and the actor's profile come back in one round trip,
-- ready for the live event once the transaction commits.
WITH a AS (
    INSERT INTO activity_entries (group_id, list_id, actor_id, kind, item_name, list_name, detail, created_at)
    VALUES (
        sqlc.arg(group_id),
        sqlc.arg(list_id),
        sqlc.narg(actor_id),
        sqlc.arg(kind),
        sqlc.narg(item_name),
        sqlc.narg(list_name),
        sqlc.narg(detail)::jsonb,
        sqlc.arg(created_at)
    )
    RETURNING *
)
SELECT a.id, a.group_id, a.list_id, a.actor_id,
       u.display_name AS actor_name, u.avatar_url AS actor_avatar_url,
       a.kind, a.item_name, a.list_name, a.detail, a.created_at
FROM a
LEFT JOIN users u ON u.id = a.actor_id;

-- name: HasRecipeBatch :one
-- Whether the group has the entry of the recipe batch with this clock
-- (ADR 0017). Reads the group's entries of 30 days via
-- activity_entries_group_created_idx; only a batch asks, once.
SELECT EXISTS (
    SELECT 1 FROM activity_entries
    WHERE group_id = sqlc.arg(group_id)
      AND kind = 'recipeAdded'
      AND detail ->> 'batchClock' = sqlc.arg(batch_clock)::text
);

-- name: ListGroupActivity :many
-- Newest first. Includes entries from archived lists and from before the
-- caller joined. Deleting a list removes its earlier entries explicitly in the
-- same transaction, leaving only the new listDeleted entry.
-- actor_id, actor_name and actor_avatar_url are NULL if the actor deleted
-- their account.
SELECT a.id, a.group_id, a.list_id, a.actor_id,
       u.display_name AS actor_name, u.avatar_url AS actor_avatar_url,
       a.kind, a.item_name, a.list_name, a.detail, a.created_at
FROM activity_entries a
LEFT JOIN users u ON u.id = a.actor_id
WHERE a.group_id = sqlc.arg(group_id)
ORDER BY a.created_at DESC, a.id DESC
LIMIT sqlc.arg(max_rows);

-- name: ListGroupActivityBefore :many
-- Keyset pagination over (created_at, id), newest first. Kept separate from
-- ListGroupActivity so Postgres can always use the index directly.
SELECT a.id, a.group_id, a.list_id, a.actor_id,
       u.display_name AS actor_name, u.avatar_url AS actor_avatar_url,
       a.kind, a.item_name, a.list_name, a.detail, a.created_at
FROM activity_entries a
LEFT JOIN users u ON u.id = a.actor_id
WHERE a.group_id = sqlc.arg(group_id)
  AND (a.created_at, a.id) < (sqlc.arg(before_created_at)::timestamptz, sqlc.arg(before_id)::uuid)
ORDER BY a.created_at DESC, a.id DESC
LIMIT sqlc.arg(max_rows);

-- name: DeleteActivityForList :exec
-- Removes all existing activity entries of a list before deleting the list so
-- only the subsequent listDeleted entry remains.
DELETE FROM activity_entries
WHERE list_id = sqlc.arg(list_id);

-- name: DeleteOldActivityEntries :execrows
-- The cleanup job. Deletes entries older than cutoff (30 days).
--
-- SKIP LOCKED leaves out the rows another transaction is changing right now,
-- for example because it deletes the household; the next run takes them. The
-- deletions of accounts, households and lists change many of these rows, each
-- in the order PostgreSQL finds them. A job that waited for one row while it
-- holds others could deadlock with them; one that never waits cannot (#570).
WITH target AS (
    SELECT a.id FROM activity_entries a
    WHERE a.created_at < sqlc.arg(cutoff)::timestamptz
    FOR UPDATE SKIP LOCKED
)
DELETE FROM activity_entries
USING target
WHERE activity_entries.id = target.id;
