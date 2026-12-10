-- +goose Up

-- Extend activity_entries to record list lifecycle actions (create, rename,
-- archive, unarchive, delete; ADR 0008 Nachtrag #188).
--
-- Drop the foreign key on list_id while keeping list_id NOT NULL:
--   1. A listDeleted entry must survive the deleted list row and keep its ID.
--   2. Keeping list_id NOT NULL is rollback-safe: an older backend binary still
--      scans list_id into uuid.UUID without failing on NULLs.
-- Deleting a list explicitly removes its earlier activity entries in the same
-- transaction; the existing activity_entries_list_id_idx index now speeds up
-- that explicit DELETE instead of ON DELETE CASCADE.
ALTER TABLE activity_entries
    DROP CONSTRAINT activity_entries_list_id_fkey,
    ADD COLUMN list_name text
        CONSTRAINT activity_entries_list_name_check CHECK (char_length(list_name) BETWEEN 1 AND 50),
    DROP CONSTRAINT activity_entries_kind_check,
    ADD CONSTRAINT activity_entries_kind_check CHECK (kind IN (
        'added',
        'checked',
        'unchecked',
        'changed',
        'moved',
        'deleted',
        'checkedRemoved',
        'listCreated',
        'listRenamed',
        'listArchived',
        'listUnarchived',
        'listDeleted'
    )),
    DROP CONSTRAINT activity_entries_check,
    ADD CONSTRAINT activity_entries_names_check CHECK (
        (kind IN ('listCreated', 'listRenamed', 'listArchived', 'listUnarchived', 'listDeleted')
            AND list_name IS NOT NULL AND item_name IS NULL)
        OR (kind = 'checkedRemoved'
            AND list_name IS NULL AND item_name IS NULL)
        OR (kind IN ('added', 'checked', 'unchecked', 'changed', 'moved', 'deleted')
            AND list_name IS NULL AND item_name IS NOT NULL)
    );

-- +goose Down

-- Only valid while no list-action entries exist and all list_id rows still
-- reference existing lists. Clean up beforehand if needed:
--   DELETE FROM activity_entries
--   WHERE list_name IS NOT NULL OR list_id NOT IN (SELECT id FROM lists);
ALTER TABLE activity_entries
    DROP CONSTRAINT activity_entries_names_check,
    DROP CONSTRAINT activity_entries_kind_check,
    DROP COLUMN list_name,
    ADD CONSTRAINT activity_entries_kind_check CHECK (kind IN (
        'added',
        'checked',
        'unchecked',
        'changed',
        'moved',
        'deleted',
        'checkedRemoved'
    )),
    ADD CONSTRAINT activity_entries_check CHECK (
        (kind = 'checkedRemoved' AND item_name IS NULL) OR
        (kind <> 'checkedRemoved' AND item_name IS NOT NULL)
    ),
    ADD CONSTRAINT activity_entries_list_id_fkey
        FOREIGN KEY (list_id) REFERENCES lists (id) ON DELETE CASCADE;
