-- +goose Up

-- The one optional image of a recipe (#285, ADR 0018). The picture itself is
-- not in the database: two JPEG files (large and preview) lie in a volume of
-- the server, this table only says which ones and what part of them to show.
-- Additive only: the previous backend never touches this table, and when it
-- deletes a recipe the row goes with it.
--
-- A table of its own instead of columns in recipes: a change of the image
-- must not touch the row of the recipe. Its server_seq and updated_at stay,
-- so a new image never looks like a changed text, and saving the text and
-- uploading an image do not wait for each other.
CREATE TABLE recipe_images (
    -- At most one row per recipe. No row: the recipe never had an image.
    recipe_id uuid             PRIMARY KEY REFERENCES recipes (id) ON DELETE CASCADE,
    -- The same global counter as recipes.server_seq, new on every change of
    -- the image. The API calls it imageSeq and answers 0 without a row, so a
    -- stored value is always higher.
    seq       bigint           NOT NULL DEFAULT nextval('change_seq') CHECK (seq > 0),
    -- Picked by the client, so a repeated upload is recognised. Not unique:
    -- it only means something within its recipe.
    image_id  uuid,
    -- Picked by the server, the name of the two files. Never sent to clients.
    file_id   uuid             UNIQUE,
    -- Size of the large file in pixels.
    width     integer          CHECK (width BETWEEN 1 AND 1600),
    height    integer          CHECK (height BETWEEN 1 AND 1600),
    -- The part to show: a point (0 to 1 from the left and from the top) and
    -- how far to enlarge. BETWEEN also refuses NaN, which PostgreSQL sorts
    -- above every number.
    focus_x   double precision CHECK (focus_x BETWEEN 0 AND 1),
    focus_y   double precision CHECK (focus_y BETWEEN 0 AND 1),
    zoom      double precision CHECK (zoom BETWEEN 1 AND 4),
    -- Removing the image keeps the row and empties it: without seq a client
    -- could not tell whether "no image" is newer than the image it knows. So
    -- a row has all of these or none.
    CONSTRAINT recipe_images_all_or_none_check
        CHECK (num_nonnulls(image_id, file_id, width, height, focus_x, focus_y, zoom) IN (0, 7))
);

-- +goose Down

DROP TABLE recipe_images;
