-- +goose Up

-- Categories (#139): the household can assign an item name to a category, for
-- example "Eier" to "chilled". Without an assignment the device computes the
-- category from the name, so nothing is stored for it. Additive only: an
-- older backend names its columns one by one, so it never notices these.
--
-- category_clock is the hybrid logical clock (HLC) of the latest assignment;
-- the later one wins. A clock without a category means the household went
-- back to the computed category: the clock stays, so an older assignment
-- that arrives late cannot win.
--
-- COLLATE "C" compares byte by byte, like Go and TypeScript. A language
-- collation may order "-" and upper and lower case differently, and the
-- clock ends in a node ID with such characters.
ALTER TABLE item_history
    ADD COLUMN category text CHECK (category IN (
        'produce',
        'bakery',
        'meat',
        'chilled',
        'pantry',
        'snacks',
        'drinks',
        'drugstore',
        'household',
        'frozen',
        'other'
    )),
    ADD COLUMN category_clock text COLLATE "C",
    ADD CONSTRAINT item_history_category_clock_check
        CHECK (category IS NULL OR category_clock IS NOT NULL);

-- +goose Down

-- Drops the CHECKs with the columns.
ALTER TABLE item_history
    DROP COLUMN category,
    DROP COLUMN category_clock;
