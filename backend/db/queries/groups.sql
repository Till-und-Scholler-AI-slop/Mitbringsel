-- name: CreateGroup :one
INSERT INTO groups (name, created_by)
VALUES ($1, $2)
RETURNING *;

-- name: AddGroupMember :exec
INSERT INTO group_members (group_id, user_id, role)
VALUES ($1, $2, $3);

-- name: GetGroup :one
SELECT * FROM groups
WHERE id = $1;

-- name: LockGroup :one
-- Locks the group row until the transaction ends. Membership changes take
-- this lock first, so two of them on the same group run one after the
-- other: an admin cannot remove a member on the strength of a role that
-- the owner takes away at the same moment.
SELECT id FROM groups
WHERE id = $1
FOR UPDATE;

-- name: KeepGroup :one
-- Keeps a group from being deleted until the transaction ends; no row if it
-- is gone. FOR KEY SHARE is the weakest row lock, the one a foreign key
-- takes, too: a DELETE and LockGroup wait for it, but a rename and other
-- transactions that only keep the group do not. Whoever also locks lists or
-- items takes this lock first, because deleting a group locks them in that
-- order. Only KeepUser comes before it. The whole order is written down in
-- docs/data-model.md, "Sperrreihenfolge".
SELECT id FROM groups
WHERE id = $1
FOR KEY SHARE;

-- name: CountOwnedGroups :one
-- How many groups the user has created and still owns.
SELECT count(*) FROM group_members
WHERE user_id = $1 AND role = 'owner';

-- name: GetGroupMemberRole :one
SELECT role FROM group_members
WHERE group_id = $1 AND user_id = $2;

-- name: ListGroupsForUser :many
-- The user's groups with their role in each, oldest first.
SELECT sqlc.embed(g), m.role
FROM groups g
JOIN group_members m ON m.group_id = g.id
WHERE m.user_id = $1
ORDER BY g.created_at, g.id;

-- name: ListGroupMembers :many
-- Members of several groups at once, so a list of groups needs one query
-- for all their members instead of one per group.
SELECT m.group_id, m.user_id, m.role, m.joined_at, u.display_name, u.avatar_url
FROM group_members m
JOIN users u ON u.id = m.user_id
WHERE m.group_id = ANY(sqlc.arg(group_ids)::uuid[])
ORDER BY m.group_id, m.joined_at, m.user_id;

-- name: RenameGroup :one
UPDATE groups
SET name       = $2,
    updated_at = now()
WHERE id = $1
RETURNING *;

-- name: DeleteGroup :execrows
-- Members go with the group (ON DELETE CASCADE).
DELETE FROM groups
WHERE id = $1;

-- name: RemoveGroupMember :execrows
DELETE FROM group_members
WHERE group_id = $1 AND user_id = $2;

-- name: SetGroupMemberRole :execrows
UPDATE group_members
SET role = $3
WHERE group_id = $1 AND user_id = $2;

-- name: LockGroupsOfAccount :exec
-- Before an account is deleted: locks the user's groups and those they have
-- left, but in which an entry of the activity, an invite or the group itself
-- still names them. The deletion empties that name in many rows, in the order
-- PostgreSQL finds them. Whoever deletes such a group changes the same rows,
-- but locks the group first, so the two run one after the other (#570).
-- Membership changes, invites and writes in these groups wait, too.
--
-- One statement, ordered by id: locking the user's own groups first and the
-- others after them would deadlock two accounts that have left each other's
-- group. The user has to be locked before (LockUser), so nothing new can name
-- them. ARRAY(...) as in LockItemsInGroup.
SELECT id FROM groups
WHERE id = ANY(ARRAY(
    SELECT m.group_id FROM group_members m WHERE m.user_id = sqlc.arg(user_id)::uuid
    UNION
    SELECT a.group_id FROM activity_entries a WHERE a.actor_id = sqlc.arg(user_id)::uuid
    UNION
    SELECT i.group_id FROM group_invites i WHERE i.created_by = sqlc.arg(user_id)::uuid
    UNION
    SELECT c.id FROM groups c WHERE c.created_by = sqlc.arg(user_id)::uuid
))
ORDER BY id
FOR UPDATE;

-- name: CountListsByGroup :many
-- Lists per group, archived ones included. Groups without lists are missing.
SELECT group_id, count(*) AS list_count
FROM lists
WHERE group_id = ANY(sqlc.arg(group_ids)::uuid[])
GROUP BY group_id;
