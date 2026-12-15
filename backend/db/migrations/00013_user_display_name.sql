-- +goose Up

-- A display name of the user's own choice (ADR 0015). display_name stays the
-- effective name every reader joins; google_name keeps what the login
-- provider sent (or the email fallback), so a custom name can be reset and
-- survives the next sign-in. Additive only: the previous backend ignores both
-- columns, which is why google_name stays nullable (it inserts users without
-- it).
ALTER TABLE users
    ADD COLUMN google_name      text,
    ADD COLUMN display_name_set boolean NOT NULL DEFAULT false;

-- Until now display_name always was the provider name or the email fallback.
UPDATE users SET google_name = display_name;

-- +goose Down

ALTER TABLE users
    DROP COLUMN display_name_set,
    DROP COLUMN google_name;
