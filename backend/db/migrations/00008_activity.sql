-- +goose Up

-- Activity log of a household (ADR 0008). Each accepted item change writes an
-- entry in the same transaction. Visible to all members, including entries
-- from before they joined and from archived lists.
CREATE TABLE activity_entries (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    group_id    uuid        NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    list_id     uuid        NOT NULL REFERENCES lists (id) ON DELETE CASCADE,
    -- NULL once the person deleted their account; the entry stays.
    actor_id    uuid        REFERENCES users (id) ON DELETE SET NULL,
    -- Fixed set of kinds as text + CHECK instead of a Postgres enum, so new
    -- kinds (e.g. list actions later) can be added without altering an enum.
    kind        text        NOT NULL CHECK (kind IN (
                                'added',
                                'checked',
                                'unchecked',
                                'changed',
                                'moved',
                                'deleted',
                                'checkedRemoved'
                            )),
    -- Item name at the time of the change. NULL for batch removals
    -- (checkedRemoved), where multiple items were removed at once.
    item_name   text        CHECK (char_length(item_name) BETWEEN 1 AND 100),
    -- Extra data depending on kind (e.g. new values for changed, source list
    -- for moved, count for checkedRemoved). NULL when none.
    detail      jsonb,
    created_at  timestamptz NOT NULL DEFAULT now(),

    CHECK (
        (kind = 'checkedRemoved' AND item_name IS NULL) OR
        (kind <> 'checkedRemoved' AND item_name IS NOT NULL)
    )
);

-- Feed query with keyset paging (newest first); also covers group_id cascades.
CREATE INDEX activity_entries_group_created_idx
    ON activity_entries (group_id, created_at DESC, id DESC);

-- Speeds up ON DELETE CASCADE when a list is deleted.
CREATE INDEX activity_entries_list_id_idx
    ON activity_entries (list_id);

-- Speeds up the hourly 30-day retention cleanup.
CREATE INDEX activity_entries_created_at_idx
    ON activity_entries (created_at);

-- +goose Down

DROP TABLE activity_entries;
