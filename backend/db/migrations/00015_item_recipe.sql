-- +goose Up

-- "Put on the list" (#455, ADR 0017): an item remembers the recipe it came
-- from. Additive only: an older backend names its columns one by one, so it
-- never notices the new one.
--
-- NULL means the item came from no recipe, or from one that is gone:
-- deleting a recipe (or the account of its author) keeps the items, they
-- belong to the household and only lose the reference. Set when the item is
-- created and never changed by an edit, so it has no clock in field_clocks.
ALTER TABLE items
    ADD COLUMN recipe_id uuid
        CONSTRAINT items_recipe_id_fkey REFERENCES recipes (id) ON DELETE SET NULL;

-- Keeps ON DELETE SET NULL from scanning all items for every deleted recipe.
-- Partial: most items come from no recipe.
CREATE INDEX items_recipe_id_idx ON items (recipe_id)
    WHERE recipe_id IS NOT NULL;

-- One activity entry for a whole batch of ingredients. Like checkedRemoved
-- it names neither an item nor a list; the count and the recipe are in
-- detail. Both CHECKs list the kinds, so both have to learn the new one.
ALTER TABLE activity_entries
    DROP CONSTRAINT activity_entries_kind_check,
    ADD CONSTRAINT activity_entries_kind_check CHECK (kind IN (
        'added',
        'checked',
        'unchecked',
        'changed',
        'moved',
        'deleted',
        'checkedRemoved',
        'recipeAdded',
        'listCreated',
        'listRenamed',
        'listArchived',
        'listUnarchived',
        'listDeleted'
    )),
    DROP CONSTRAINT activity_entries_names_check,
    ADD CONSTRAINT activity_entries_names_check CHECK (
        (kind IN ('listCreated', 'listRenamed', 'listArchived', 'listUnarchived', 'listDeleted')
            AND list_name IS NOT NULL AND item_name IS NULL)
        OR (kind IN ('checkedRemoved', 'recipeAdded')
            AND list_name IS NULL AND item_name IS NULL)
        OR (kind IN ('added', 'checked', 'unchecked', 'changed', 'moved', 'deleted')
            AND list_name IS NULL AND item_name IS NOT NULL)
    );

-- +goose Down

-- The CHECKs below would refuse these entries.
DELETE FROM activity_entries WHERE kind = 'recipeAdded';

ALTER TABLE activity_entries
    DROP CONSTRAINT activity_entries_names_check,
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
    ADD CONSTRAINT activity_entries_names_check CHECK (
        (kind IN ('listCreated', 'listRenamed', 'listArchived', 'listUnarchived', 'listDeleted')
            AND list_name IS NOT NULL AND item_name IS NULL)
        OR (kind = 'checkedRemoved'
            AND list_name IS NULL AND item_name IS NULL)
        OR (kind IN ('added', 'checked', 'unchecked', 'changed', 'moved', 'deleted')
            AND list_name IS NULL AND item_name IS NOT NULL)
    );

-- Drops the index and the foreign key with it.
ALTER TABLE items
    DROP COLUMN recipe_id;
