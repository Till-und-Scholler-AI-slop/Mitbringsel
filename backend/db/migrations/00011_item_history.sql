-- +goose Up

-- Household item history for autocomplete suggestions (ADR 0013).
-- Stored per household without user attribution so deleting an account never
-- breaks shared suggestions; deleting a household removes its history via
-- ON DELETE CASCADE.
CREATE TABLE item_history (
    id              uuid        PRIMARY KEY DEFAULT uuidv7(),
    group_id        uuid        NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    normalized_name text        NOT NULL CHECK (char_length(normalized_name) >= 1),
    display_name    text        NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 100),
    last_quantity   numeric     CHECK (last_quantity > 0),
    last_unit       text        CHECK (last_unit IN ('piece', 'g', 'kg', 'ml', 'l', 'pack')),
    use_count       integer     NOT NULL DEFAULT 1 CHECK (use_count >= 1),
    last_used_at    timestamptz NOT NULL DEFAULT now()
);

-- One history entry per normalized item name within a household.
CREATE UNIQUE INDEX item_history_group_normalized_name_idx
    ON item_history (group_id, normalized_name);

-- Serves GET /groups/{groupId}/suggestions (newest first, capped at 500)
-- and speeds up ON DELETE CASCADE when a group is deleted.
CREATE INDEX item_history_group_last_used_idx
    ON item_history (group_id, last_used_at DESC);

-- One-time backfill from all existing items (including tombstones and archived
-- lists). Each normalized name gets the total count, the latest created_at,
-- and the display name / quantity / unit of the newest item.
WITH normalized AS (
    SELECT
        l.group_id,
        lower(normalize(btrim(regexp_replace(i.name, '\s+', ' ', 'g')), NFC)) AS normalized_name,
        i.name AS display_name,
        i.quantity,
        i.unit,
        i.created_at,
        i.id
    FROM items i
    JOIN lists l ON l.id = i.list_id
),
aggregated AS (
    SELECT
        group_id,
        normalized_name,
        count(*)::integer AS use_count,
        max(created_at) AS last_used_at
    FROM normalized
    WHERE normalized_name <> ''
    GROUP BY group_id, normalized_name
),
latest AS (
    SELECT DISTINCT ON (group_id, normalized_name)
        group_id,
        normalized_name,
        display_name,
        quantity,
        unit
    FROM normalized
    WHERE normalized_name <> ''
    ORDER BY group_id, normalized_name, created_at DESC, id DESC
)
INSERT INTO item_history (group_id, normalized_name, display_name, last_quantity, last_unit, use_count, last_used_at)
SELECT
    a.group_id,
    a.normalized_name,
    l.display_name,
    l.quantity,
    l.unit,
    a.use_count,
    a.last_used_at
FROM aggregated a
JOIN latest l
  ON l.group_id = a.group_id
 AND l.normalized_name = a.normalized_name;

-- +goose Down

DROP TABLE item_history;
