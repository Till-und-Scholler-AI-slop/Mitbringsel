package activity

import (
	"encoding/base64"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
)

// Cursor identifies a position in the activity feed for keyset pagination over
// (created_at, id). The API exposes it as an opaque base64url string.
type Cursor struct {
	CreatedAt time.Time
	ID        uuid.UUID
}

// Encode turns the cursor into an opaque URL-safe string.
func (c Cursor) Encode() string {
	raw := c.CreatedAt.UTC().Format(time.RFC3339Nano) + "|" + c.ID.String()
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

// DecodeCursor parses an opaque cursor string back into its timestamp and ID.
func DecodeCursor(token string) (Cursor, error) {
	if token == "" {
		return Cursor{}, fmt.Errorf("%w: empty cursor", ErrInvalidCursor)
	}
	raw, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil {
		return Cursor{}, fmt.Errorf("%w: %w", ErrInvalidCursor, err)
	}
	tsPart, idPart, ok := strings.Cut(string(raw), "|")
	if !ok || tsPart == "" || idPart == "" {
		return Cursor{}, fmt.Errorf("%w: missing separator", ErrInvalidCursor)
	}
	createdAt, err := time.Parse(time.RFC3339Nano, tsPart)
	if err != nil {
		return Cursor{}, fmt.Errorf("%w: invalid timestamp", ErrInvalidCursor)
	}
	id, err := uuid.Parse(idPart)
	if err != nil || id == uuid.Nil {
		return Cursor{}, fmt.Errorf("%w: invalid id", ErrInvalidCursor)
	}
	return Cursor{CreatedAt: createdAt.UTC(), ID: id}, nil
}
