-- +goose Up

-- Whether the user ever saved locale or theme. Until then the columns hold
-- defaults only, and the client sends its local choice instead of taking
-- them (ADR 0011). Additive, so the previous backend keeps working.
ALTER TABLE users
    ADD COLUMN preferences_set boolean NOT NULL DEFAULT false;

-- +goose Down

ALTER TABLE users
    DROP COLUMN preferences_set;
