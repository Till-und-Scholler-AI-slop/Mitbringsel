package activity

import (
	"encoding/base64"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestCursorRoundTrip(t *testing.T) {
	id := uuid.MustParse("0190a8c4-0000-7000-8000-000000000001")
	// Use a non-UTC timezone to verify Encode normalizes to UTC.
	zone := time.FixedZone("CET", 3600)
	ts := time.Date(2026, 6, 15, 14, 30, 5, 123456000, zone)

	encoded := Cursor{CreatedAt: ts, ID: id}.Encode()
	got, err := DecodeCursor(encoded)
	if err != nil {
		t.Fatalf("DecodeCursor(%q) error = %v", encoded, err)
	}
	if !got.CreatedAt.Equal(ts) {
		t.Errorf("CreatedAt = %v, want %v", got.CreatedAt, ts)
	}
	if got.CreatedAt.Location() != time.UTC {
		t.Errorf("CreatedAt location = %v, want UTC", got.CreatedAt.Location())
	}
	if got.ID != id {
		t.Errorf("ID = %v, want %v", got.ID, id)
	}
}

func TestDecodeCursorInvalid(t *testing.T) {
	encode := func(s string) string {
		return base64.RawURLEncoding.EncodeToString([]byte(s))
	}

	tests := []struct {
		name  string
		token string
	}{
		{name: "empty", token: ""},
		{name: "bad base64", token: "!!!not-base64!!!"},
		{name: "padded base64", token: base64.URLEncoding.EncodeToString([]byte("2026-06-15T12:00:00.1Z|0190a8c4-0000-7000-8000-000000000001"))},
		{name: "missing separator", token: encode("2026-06-15T12:00:00Z")},
		{name: "empty timestamp", token: encode("|0190a8c4-0000-7000-8000-000000000001")},
		{name: "empty id", token: encode("2026-06-15T12:00:00Z|")},
		{name: "invalid timestamp", token: encode("not-a-time|0190a8c4-0000-7000-8000-000000000001")},
		{name: "invalid uuid", token: encode("2026-06-15T12:00:00Z|not-a-uuid")},
		{name: "nil uuid", token: encode("2026-06-15T12:00:00Z|" + uuid.Nil.String())},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := DecodeCursor(tc.token); !errors.Is(err, ErrInvalidCursor) {
				t.Errorf("DecodeCursor(%q) error = %v, want ErrInvalidCursor", tc.token, err)
			}
		})
	}
}
