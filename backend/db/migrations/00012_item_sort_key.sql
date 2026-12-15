-- +goose Up
-- Shared order of the items of a list (ADR 0014): fractional indexing keys,
-- ordered by (sort_key, id). COLLATE "C" compares bytes, the same as Go and
-- TypeScript compare keys. The default keeps the previous backend working
-- after a rollback (it inserts without the column); such items start at the
-- top. The CHECK repeats the basic rules of fracindex.Validate.
ALTER TABLE items
    ADD COLUMN sort_key text COLLATE "C" NOT NULL DEFAULT 'a0'
        CHECK (char_length(sort_key) BETWEEN 2 AND 128 AND sort_key ~ '^[0-9A-Za-z]+$');

-- Backfill: the order so far (created_at, id) per list, as the keys that
-- appending from "a0" gives (fracindex.KeyBetween(last, "")): a0..az, then
-- b00..bzz, then c000.. Tombstones get a key too. No clock is set, so the
-- first reorder of these items wins, as with listId.
WITH ranked AS (
    SELECT id, (row_number() OVER (PARTITION BY list_id ORDER BY created_at, id) - 1)::int AS n
    FROM items
), d AS (SELECT '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'::text AS g)
UPDATE items i
SET sort_key = CASE
    WHEN r.n < 62 THEN 'a' || substr(d.g, r.n + 1, 1)
    WHEN r.n < 3906 THEN 'b' || substr(d.g, (r.n - 62) / 62 + 1, 1) || substr(d.g, (r.n - 62) % 62 + 1, 1)
    ELSE 'c' || substr(d.g, (r.n - 3906) / 3844 + 1, 1) || substr(d.g, ((r.n - 3906) / 62) % 62 + 1, 1)
              || substr(d.g, (r.n - 3906) % 62 + 1, 1)
END
FROM ranked r, d
WHERE i.id = r.id;

-- +goose Down
ALTER TABLE items DROP COLUMN sort_key;
