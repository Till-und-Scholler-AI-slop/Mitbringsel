-- +goose Up

-- Recipes belong to their author, not to a household (#285). Who else may
-- read one follows from its visibility and from the households the author
-- shares with the reader right now, see recipe_readable below. Additive
-- only: the previous backend never touches these tables.
CREATE TABLE recipes (
    -- The default serves recipes the server creates; a client may send its
    -- own UUIDv7 so that a repeated create finds the first one.
    id               uuid        PRIMARY KEY DEFAULT uuidv7(),
    -- Deleting the account deletes its recipes, public ones included.
    author_id        uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- text + CHECK instead of ENUM, like users.locale. 'public' is allowed
    -- from the start; the service rejects it until the public phase.
    visibility       text        NOT NULL CHECK (visibility IN ('private', 'households', 'public')),
    -- The service trims and checks every length first; the CHECKs are the
    -- safety net for anything that bypasses it.
    title            text        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
    description      text        CHECK (char_length(description) BETWEEN 1 AND 1000),
    servings         integer     NOT NULL CHECK (servings BETWEEN 1 AND 100),
    -- The one optional duration (preparation and cooking together). NULL =
    -- not given.
    duration_minutes integer     CHECK (duration_minutes BETWEEN 1 AND 1440),
    source_url       text        CHECK (char_length(source_url) BETWEEN 1 AND 2000),
    -- Each step is 1 to 2000 characters; the service checks that, because a
    -- CHECK cannot loop over the elements. No NULL element: Go reads the
    -- steps as []string and would fail on one.
    steps            text[]      NOT NULL DEFAULT '{}'
                                 CHECK (cardinality(steps) <= 50)
                                 CHECK (array_position(steps, NULL) IS NULL),
    -- Classification: fixed sets, displayed via i18n. A new value needs a
    -- migration that replaces the CHECK (like 00009). "<@" means "is
    -- contained in": every element must be one of the listed values.
    course           text        CHECK (course IN ('breakfast', 'starter', 'soup', 'salad', 'main',
                                                   'side', 'dessert', 'baking', 'snack', 'drink')),
    diets            text[]      NOT NULL DEFAULT '{}'
                                 CHECK (diets <@ ARRAY['vegetarian', 'vegan', 'glutenFree', 'lactoseFree']::text[]),
    difficulty       text        CHECK (difficulty IN ('easy', 'medium', 'elaborate')),
    -- No season means all year round.
    seasons          text[]      NOT NULL DEFAULT '{}'
                                 CHECK (seasons <@ ARRAY['spring', 'summer', 'autumn', 'winter']::text[]),
    cuisine          text        CHECK (cuisine IN ('german', 'italian', 'mediterranean', 'middleEastern',
                                                    'indian', 'asian', 'mexican')),
    -- Language of the text, taken from the author's profile on create.
    locale           text        NOT NULL CHECK (locale IN ('de', 'en')),
    -- The recipe this one was copied from. The copy outlives its original.
    copied_from_id   uuid        REFERENCES recipes (id) ON DELETE SET NULL,
    -- Set when the operator hides a public recipe. Always NULL until the
    -- public phase, but the read rule already honours it.
    hidden_at        timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    -- Same global counter as lists and items; the service draws a new value
    -- on every accepted save, so clients can tell an outdated copy.
    server_seq       bigint      NOT NULL DEFAULT nextval('change_seq')
);

-- "My recipes", the recipes of household mates, and the cascade when an
-- account is deleted.
CREATE INDEX recipes_author_id_idx ON recipes (author_id);

-- Keeps ON DELETE SET NULL from scanning the whole table for every deleted
-- recipe. Partial: most recipes are no copy.
CREATE INDEX recipes_copied_from_id_idx ON recipes (copied_from_id)
    WHERE copied_from_id IS NOT NULL;

-- The ingredients of a recipe, in order. A save replaces all rows of the
-- recipe, so a row has no ID of its own: it would never stay the same.
CREATE TABLE recipe_ingredients (
    recipe_id uuid    NOT NULL REFERENCES recipes (id) ON DELETE CASCADE,
    -- 0-based place in the ingredient list.
    position  integer NOT NULL CHECK (position BETWEEN 0 AND 99),
    name      text    NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
    quantity  numeric CHECK (quantity > 0),
    -- A superset of items.unit, with the units recipes need on top.
    unit      text    CHECK (unit IN ('piece', 'g', 'kg', 'ml', 'l', 'pack',
                                      'tsp', 'tbsp', 'pinch', 'bunch', 'can', 'clove', 'slice')),
    note      text    CHECK (char_length(note) BETWEEN 1 AND 200),
    optional  boolean NOT NULL DEFAULT false,
    -- A free heading such as "For the dough"; neighbours with the same
    -- heading form a group.
    section   text    CHECK (char_length(section) BETWEEN 1 AND 50),
    -- Optional: the step (1-based index into recipes.steps) that needs this
    -- ingredient, for an editor that works step by step. The service checks
    -- that the step exists.
    step_no   integer CHECK (step_no BETWEEN 1 AND 50),
    PRIMARY KEY (recipe_id, position),
    -- "g" without an amount means nothing.
    CHECK (unit IS NULL OR quantity IS NOT NULL)
);

-- Recipes a user saved ("Merken") to find them again. A saved recipe that
-- is no longer readable keeps its row and simply does not show up.
CREATE TABLE recipe_saves (
    user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    recipe_id  uuid        NOT NULL REFERENCES recipes (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, recipe_id)
);

-- Speeds up the cascade when a recipe is deleted (the primary key starts
-- with user_id and cannot help there).
CREATE INDEX recipe_saves_recipe_id_idx ON recipe_saves (recipe_id);

-- The read rule, defined once and called by every query that reads a
-- recipe (like item_history_key):
--   - the author always reads their own recipe, hidden or not;
--   - a hidden recipe is invisible to everyone else;
--   - 'public' is readable by every signed-in user;
--   - 'households' is readable by everyone who shares at least one household
--     with the author right now.
-- Leaving or deleting a household changes no row, only this answer. STABLE
-- because it reads group_members: the answer may change between statements,
-- never within one. NULL inputs (such as the missing original of a LEFT
-- JOIN) give false, never NULL.
--
-- Performance: PostgreSQL does not inline this function (its body has a
-- sub-query), so the planner sees a call per row and no index inside it.
-- Never use it as the only filter: first narrow the candidates by indexed
-- columns (author_id via recipes_author_id_idx, the user's recipe_saves,
-- later the public recipes), then apply the function to those rows. Check
-- the plan with EXPLAIN against test data.
-- +goose StatementBegin
CREATE FUNCTION recipe_readable(recipe_author uuid, recipe_visibility text,
                                recipe_hidden_at timestamptz, viewer uuid) RETURNS boolean
    LANGUAGE sql STABLE PARALLEL SAFE
    RETURN COALESCE(
           recipe_author = viewer
        OR (recipe_hidden_at IS NULL AND (
               recipe_visibility = 'public'
            OR (recipe_visibility = 'households' AND EXISTS (
                    SELECT 1
                    FROM group_members a
                    JOIN group_members v ON v.group_id = a.group_id
                    WHERE a.user_id = recipe_author AND v.user_id = viewer)))),
           false);
-- +goose StatementEnd

-- +goose Down

DROP FUNCTION recipe_readable(uuid, text, timestamptz, uuid);
DROP TABLE recipe_saves;
DROP TABLE recipe_ingredients;
DROP TABLE recipes;
