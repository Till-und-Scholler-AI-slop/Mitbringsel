-- Queries of the recipes (#285). Every query that returns a recipe to a
-- reader applies recipe_readable (migration 00014). The function is not
-- inlined, so it is never the only filter: each query first finds its rows
-- by an index (a primary key, or the indexes the comment of the query
-- names), then applies the rule to them.

-- name: CountRecipesByAuthor :one
-- Uses recipes_author_id_idx.
SELECT count(*) FROM recipes
WHERE author_id = $1;

-- name: InsertRecipe :one
-- The language comes from the author's profile. A recipe with the same ID
-- inserts nothing and returns no row (a repeated create); a missing author
-- fails on NOT NULL and the foreign key instead. copied_from_id is the
-- original only if the author may read it and did not write it; otherwise
-- (unknown, not readable, the zero UUID, an own recipe) the copy is stored
-- without a link. Uses the primary key.
INSERT INTO recipes (
    id, author_id, visibility, title, description, servings, duration_minutes,
    source_url, steps, course, diets, difficulty, seasons, cuisine, locale,
    copied_from_id
) VALUES (
    sqlc.arg(id), sqlc.arg(author_id), sqlc.arg(visibility), sqlc.arg(title),
    sqlc.narg(description), sqlc.arg(servings), sqlc.narg(duration_minutes),
    sqlc.narg(source_url), sqlc.arg(steps), sqlc.narg(course), sqlc.arg(diets),
    sqlc.narg(difficulty), sqlc.arg(seasons), sqlc.narg(cuisine),
    (SELECT u.locale FROM users u WHERE u.id = sqlc.arg(author_id)),
    (SELECT o.id FROM recipes o
     WHERE o.id = sqlc.arg(copied_from_id)::uuid
       AND o.author_id <> sqlc.arg(author_id)
       AND recipe_readable(o.author_id, o.visibility, o.hidden_at, sqlc.arg(author_id)))
)
ON CONFLICT (id) DO NOTHING
RETURNING id;

-- name: InsertRecipeIngredients :copyfrom
-- All ingredients of a recipe in one COPY instead of one INSERT each.
INSERT INTO recipe_ingredients (
    recipe_id, position, name, quantity, unit, note, optional, section, step_no
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);

-- name: DeleteRecipeIngredients :exec
-- Uses the primary key (recipe_id, position).
DELETE FROM recipe_ingredients
WHERE recipe_id = $1;

-- name: ListReadableRecipes :many
-- The recipes with these IDs as the viewer sees them, ordered by ID; an ID
-- that does not exist or that the viewer may not read is left out. Every
-- join uses a primary key, so the read rule runs on at most two rows per
-- ID: the recipe and its original. The original only shows if the viewer
-- may read it; a deleted original is NULL already (ON DELETE SET NULL), and
-- the LEFT JOIN then gives NULL columns. The image columns are NULL without
-- an image; image_seq is 0 if there never was one. file_id is left out on
-- purpose: it never goes to a client.
SELECT sqlc.embed(r),
       u.display_name AS author_name,
       u.avatar_url   AS author_avatar_url,
       EXISTS (
           SELECT 1 FROM recipe_saves s
           WHERE s.user_id = sqlc.arg(viewer) AND s.recipe_id = r.id
       ) AS saved,
       o.id            AS original_id,
       ou.display_name AS original_author_name,
       im.image_id,
       im.width        AS image_width,
       im.height       AS image_height,
       im.focus_x      AS image_focus_x,
       im.focus_y      AS image_focus_y,
       im.zoom         AS image_zoom,
       COALESCE(im.seq, 0)::bigint AS image_seq
FROM recipes r
JOIN users u ON u.id = r.author_id
LEFT JOIN recipe_images im ON im.recipe_id = r.id
LEFT JOIN recipes o
       ON o.id = r.copied_from_id
      AND recipe_readable(o.author_id, o.visibility, o.hidden_at, sqlc.arg(viewer))
LEFT JOIN users ou ON ou.id = o.author_id
WHERE r.id = ANY(sqlc.arg(ids)::uuid[])
  AND recipe_readable(r.author_id, r.visibility, r.hidden_at, sqlc.arg(viewer))
ORDER BY r.id;

-- name: ListRecipeIngredients :many
-- The ingredients of several recipes, in order. No read rule: call it only
-- with IDs a rule-checked query returned. Uses the primary key.
SELECT * FROM recipe_ingredients
WHERE recipe_id = ANY(sqlc.arg(recipe_ids)::uuid[])
ORDER BY recipe_id, position;

-- name: GetRecipeAuthor :one
-- Who wrote a recipe, without the read rule. Only for a repeated create, to
-- tell the author's own recipe from an ID someone else already uses, and
-- after an update that changed nothing, to tell a deleted recipe from an
-- outdated one; never return anything from it to a reader.
SELECT author_id FROM recipes
WHERE id = $1;

-- name: GetReadableRecipeAuthor :one
-- Who wrote a recipe, or no row if it does not exist or the viewer may not
-- read it: the check before a replace or delete, without reading the whole
-- recipe. Uses the primary key.
SELECT author_id FROM recipes
WHERE id = sqlc.arg(id)
  AND recipe_readable(author_id, visibility, hidden_at, sqlc.arg(viewer));

-- name: GetRecipeSource :one
-- The recipe as the origin of items on a list of the group (ADR 0017), or no
-- row if the viewer may not read it. group_readable says whether every
-- member of the group may read it: only then may its title go where all of
-- them see it. FOR KEY SHARE (see LockList) keeps the recipe from being
-- deleted until the transaction ends; its author can still save it. Uses the
-- primary keys of recipes and group_members.
SELECT r.title,
       NOT EXISTS (
           SELECT 1 FROM group_members m
           WHERE m.group_id = sqlc.arg(group_id)
             AND NOT recipe_readable(r.author_id, r.visibility, r.hidden_at, m.user_id)
       ) AS group_readable
FROM recipes r
WHERE r.id = sqlc.arg(id)
  AND recipe_readable(r.author_id, r.visibility, r.hidden_at, sqlc.arg(viewer))
FOR KEY SHARE OF r;

-- name: UpdateRecipeIfCurrent :execrows
-- Replaces the content if the author is right and nobody saved in between
-- (server_seq still base_seq). 0 rows: outdated, deleted, or not the
-- author's. Two saves from the same base: PostgreSQL re-checks the WHERE
-- after waiting for the row lock, so the second one updates nothing.
UPDATE recipes
SET visibility       = sqlc.arg(visibility),
    title            = sqlc.arg(title),
    description      = sqlc.narg(description),
    servings         = sqlc.arg(servings),
    duration_minutes = sqlc.narg(duration_minutes),
    source_url       = sqlc.narg(source_url),
    steps            = sqlc.arg(steps),
    course           = sqlc.narg(course),
    diets            = sqlc.arg(diets),
    difficulty       = sqlc.narg(difficulty),
    seasons          = sqlc.arg(seasons),
    cuisine          = sqlc.narg(cuisine),
    updated_at       = now(),
    server_seq       = nextval('change_seq')
WHERE id = sqlc.arg(id)
  AND author_id = sqlc.arg(author_id)
  AND server_seq = sqlc.arg(base_seq);

-- name: ListRecipeIDsByAuthor :many
-- Uses recipes_author_id_idx.
SELECT id FROM recipes
WHERE author_id = $1;

-- name: LockRecipesWithCopies :exec
-- Locks recipes that are about to be deleted, before their items. Copies
-- made by others are included: the deletion takes their link away (ON DELETE
-- SET NULL), and that must not be their first lock, because it comes after
-- the items. A copy stored while this waits is missed; then only its row is
-- locked late. Uses the primary key and recipes_copied_from_id_idx.
SELECT id FROM recipes
WHERE id = ANY(sqlc.arg(ids)::uuid[])
   OR copied_from_id = ANY(sqlc.arg(ids)::uuid[])
ORDER BY id
FOR UPDATE;

-- name: DeleteRecipe :execrows
-- Ingredients and saves go with it (ON DELETE CASCADE); copies keep their
-- content and lose the link (ON DELETE SET NULL).
DELETE FROM recipes
WHERE id = $1 AND author_id = $2;

-- name: DeleteRecipesByAuthor :exec
-- All recipes of an account that is about to be deleted. Items that came
-- from them have lost the reference already (DetachItemsFromAccount). No row
-- is fine: most users have no recipe.
DELETE FROM recipes
WHERE author_id = $1;

-- name: InsertRecipeSave :execrows
-- 0 rows: the user saved the recipe already. Uses the primary key.
INSERT INTO recipe_saves (user_id, recipe_id)
VALUES ($1, $2)
ON CONFLICT DO NOTHING;

-- name: LockSavesOfAccount :exec
-- The saves that go with an account: the user's own, and those of the user's
-- recipes. Two people who saved each other's recipes and delete their
-- accounts at once both need the same two rows. Uses the primary key and
-- recipe_saves_recipe_id_idx.
SELECT recipe_id FROM recipe_saves
WHERE user_id = sqlc.arg(user_id)::uuid
   OR recipe_id = ANY(sqlc.arg(recipe_ids)::uuid[])
ORDER BY recipe_id, user_id
FOR UPDATE;

-- name: CountReadableRecipeSaves :one
-- How many saved recipes the user may read now. A saved recipe that is no
-- longer readable keeps its row but does not count: the user cannot see it,
-- so they could not remove it to make room. Uses the primary key of
-- recipe_saves (it starts with user_id) and of recipes.
SELECT count(*) FROM recipe_saves s
JOIN recipes r ON r.id = s.recipe_id
WHERE s.user_id = sqlc.arg(user_id)
  AND recipe_readable(r.author_id, r.visibility, r.hidden_at, sqlc.arg(user_id));

-- name: DeleteRecipeSave :exec
-- No read rule: a user may always remove their own save, also of a recipe
-- they can no longer read. Uses the primary key.
DELETE FROM recipe_saves
WHERE user_id = $1 AND recipe_id = $2;

-- name: ListRecipeCollection :many
-- The viewer's collection: their own recipes, the recipes of everyone who
-- shares a household with them, and the recipes they saved, each once and
-- only if the viewer may read it. Newest first. The candidates come from
-- indexes (group_members_user_id_idx and the primary key for the mates,
-- recipes_author_id_idx for own and mates' recipes, the primary key of
-- recipe_saves for the saves), then the read rule filters them: it drops a
-- mate's private or hidden recipe and a saved recipe that is no longer
-- readable. The flags say why a recipe is in the collection; several can be
-- true. The ingredient names come in order, for search and the filter.
-- saved_at is when the viewer saved the recipe, NULL without their save
-- (the LEFT JOIN uses the primary key of recipe_saves). The image columns
-- are those of ListReadableRecipes, joined by the primary key of
-- recipe_images.
WITH mates AS (
    SELECT DISTINCT v.user_id
    FROM group_members a
    JOIN group_members v ON v.group_id = a.group_id
    WHERE a.user_id = sqlc.arg(viewer)
      AND v.user_id <> sqlc.arg(viewer)
),
candidates AS (
    SELECT r.id FROM recipes r
    WHERE r.author_id = sqlc.arg(viewer)
    UNION
    SELECT r.id FROM recipes r
    JOIN mates m ON m.user_id = r.author_id
    UNION
    SELECT s.recipe_id FROM recipe_saves s
    WHERE s.user_id = sqlc.arg(viewer)
)
SELECT r.id,
       r.server_seq,
       r.author_id,
       u.display_name AS author_name,
       u.avatar_url   AS author_avatar_url,
       r.visibility,
       r.title,
       r.servings,
       r.duration_minutes,
       r.course,
       r.diets,
       r.difficulty,
       r.seasons,
       r.cuisine,
       r.created_at,
       r.updated_at,
       ARRAY(
           SELECT i.name FROM recipe_ingredients i
           WHERE i.recipe_id = r.id
           ORDER BY i.position
       )::text[] AS ingredient_names,
       (r.author_id = sqlc.arg(viewer))::boolean AS is_mine,
       (s.user_id IS NOT NULL)::boolean AS is_saved,
       s.created_at AS saved_at,
       EXISTS (
           SELECT 1 FROM mates m
           WHERE m.user_id = r.author_id
       ) AS is_household,
       im.image_id,
       im.width        AS image_width,
       im.height       AS image_height,
       im.focus_x      AS image_focus_x,
       im.focus_y      AS image_focus_y,
       im.zoom         AS image_zoom,
       COALESCE(im.seq, 0)::bigint AS image_seq
FROM candidates c
JOIN recipes r ON r.id = c.id
JOIN users u ON u.id = r.author_id
LEFT JOIN recipe_saves s
       ON s.user_id = sqlc.arg(viewer) AND s.recipe_id = r.id
LEFT JOIN recipe_images im ON im.recipe_id = r.id
WHERE recipe_readable(r.author_id, r.visibility, r.hidden_at, sqlc.arg(viewer))
ORDER BY r.created_at DESC, r.id;

-- name: GetRecipeImage :one
-- The image of a recipe, without the read rule: call it only after checking
-- the author. No row: the recipe does not exist. The columns are NULL without
-- an image, seq is 0 if there never was one. Uses the primary keys.
SELECT im.image_id, im.width, im.height, im.focus_x, im.focus_y, im.zoom,
       COALESCE(im.seq, 0)::bigint AS seq
FROM recipes r
LEFT JOIN recipe_images im ON im.recipe_id = r.id
WHERE r.id = $1;

-- name: PutRecipeImage :execrows
-- Sets or replaces the image if nobody changed it since base_seq. 0 rows:
-- somebody did. Two uploads from the same base: the second one waits for the
-- row of the first, then PostgreSQL checks the last WHERE against the new
-- row, so it changes nothing. The first WHERE is for a recipe without a row,
-- where the last one does not run: only 0 is right then. A recipe that was
-- just deleted fails on the foreign key.
INSERT INTO recipe_images (recipe_id, image_id, file_id, width, height, focus_x, focus_y, zoom)
SELECT sqlc.arg(recipe_id)::uuid, sqlc.arg(image_id)::uuid, sqlc.arg(file_id)::uuid,
       sqlc.arg(width)::integer, sqlc.arg(height)::integer,
       sqlc.arg(focus_x)::double precision, sqlc.arg(focus_y)::double precision,
       sqlc.arg(zoom)::double precision
WHERE sqlc.arg(base_seq)::bigint = 0
   OR EXISTS (SELECT 1 FROM recipe_images e WHERE e.recipe_id = sqlc.arg(recipe_id)::uuid)
ON CONFLICT (recipe_id) DO UPDATE
SET seq      = nextval('change_seq'),
    image_id = excluded.image_id,
    file_id  = excluded.file_id,
    width    = excluded.width,
    height   = excluded.height,
    focus_x  = excluded.focus_x,
    focus_y  = excluded.focus_y,
    zoom     = excluded.zoom
WHERE recipe_images.seq = sqlc.arg(base_seq)::bigint;

-- name: CopyRecipeImage :execrows
-- The image of a recipe that was just created as a copy, with files of its
-- own. The original is checked again here, as the files were copied before
-- the transaction began: 0 rows if the author of the copy may not read it
-- (any more), or if its image is another one by now. Only reads the
-- original, so it locks no row of it. Uses the primary keys.
INSERT INTO recipe_images (recipe_id, image_id, file_id, width, height, focus_x, focus_y, zoom)
SELECT sqlc.arg(recipe_id)::uuid, sqlc.arg(image_id)::uuid, sqlc.arg(file_id)::uuid,
       im.width, im.height,
       sqlc.arg(focus_x)::double precision, sqlc.arg(focus_y)::double precision,
       sqlc.arg(zoom)::double precision
FROM recipe_images im
JOIN recipes o ON o.id = im.recipe_id
WHERE im.recipe_id = sqlc.arg(original_id)::uuid
  AND im.file_id = sqlc.arg(original_file_id)::uuid
  AND recipe_readable(o.author_id, o.visibility, o.hidden_at, sqlc.arg(viewer));

-- name: SetRecipeImageCrop :execrows
-- 0 rows: another image, changed since base_seq, or none.
UPDATE recipe_images
SET seq     = nextval('change_seq'),
    focus_x = sqlc.arg(focus_x)::double precision,
    focus_y = sqlc.arg(focus_y)::double precision,
    zoom    = sqlc.arg(zoom)::double precision
WHERE recipe_id = sqlc.arg(recipe_id)
  AND image_id = sqlc.arg(image_id)::uuid
  AND seq = sqlc.arg(base_seq);

-- name: RemoveRecipeImage :execrows
-- Empties the row instead of deleting it: its seq tells clients that "no
-- image" is newer than the image they know. 0 rows: changed since base_seq,
-- or no image.
UPDATE recipe_images
SET seq      = nextval('change_seq'),
    image_id = NULL,
    file_id  = NULL,
    width    = NULL,
    height   = NULL,
    focus_x  = NULL,
    focus_y  = NULL,
    zoom     = NULL
WHERE recipe_id = sqlc.arg(recipe_id)
  AND seq = sqlc.arg(base_seq)
  AND image_id IS NOT NULL;

-- name: GetReadableRecipeImageFile :one
-- The name of the files of an image, or no row if the recipe does not have
-- this image (any more) or the viewer may not read the recipe. The name is
-- for the server only. Uses the primary keys.
SELECT im.file_id::uuid AS file_id
FROM recipe_images im
JOIN recipes r ON r.id = im.recipe_id
WHERE im.recipe_id = sqlc.arg(recipe_id)
  AND im.image_id = sqlc.arg(image_id)::uuid
  AND recipe_readable(r.author_id, r.visibility, r.hidden_at, sqlc.arg(viewer));

-- name: ListRecipeImageFiles :many
-- The names of all files in use, for the cleanup job.
SELECT file_id::uuid AS file_id FROM recipe_images
WHERE file_id IS NOT NULL;
