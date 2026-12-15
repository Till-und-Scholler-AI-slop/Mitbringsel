package user

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
)

// fakePublisher records whose display name changed.
type fakePublisher struct {
	changed []uuid.UUID
}

func (p *fakePublisher) DisplayNameChanged(_ context.Context, userID uuid.UUID) {
	p.changed = append(p.changed, userID)
}

func TestNormalizeDisplayName(t *testing.T) {
	// Escapes instead of literal characters, so the invisible ones are
	// visible in the test.
	const (
		family  = "\U0001F468\u200D\U0001F469\u200D\U0001F467"       // man ZWJ woman ZWJ girl
		persian = "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645" // "mi-khaham", needs the ZWNJ
	)

	tests := []struct {
		name    string
		raw     string
		want    string
		wantErr bool
	}{
		{name: "plain name", raw: "Anna", want: "Anna"},
		{name: "surrounding whitespace is trimmed", raw: "  Anna Müller \t", want: "Anna Müller"},
		{name: "inner whitespace runs collapse", raw: "Anna \t  Maria\nMüller", want: "Anna Maria Müller"},
		{name: "non-breaking and ideographic spaces collapse", raw: "Anna\u00A0\u3000Müller", want: "Anna Müller"},
		// NEL is a control character, but Unicode also counts it as
		// whitespace, so it collapses like a line break instead of being
		// rejected. Harmless: the stored name has no NEL.
		{name: "next line collapses to one space", raw: "\u0085Anna\u0085Müller\u0085", want: "Anna Müller"},
		{name: "empty", raw: "", wantErr: true},
		{name: "only whitespace", raw: " \t\n ", wantErr: true},
		{name: "40 characters", raw: strings.Repeat("ä", 40), want: strings.Repeat("ä", 40)},
		{name: "41 characters", raw: strings.Repeat("ä", 41), wantErr: true},
		{name: "40 characters after trimming", raw: "  " + strings.Repeat("a", 40) + "  ", want: strings.Repeat("a", 40)},
		{name: "emoji counts once", raw: strings.Repeat("🍎", 40), want: strings.Repeat("🍎", 40)},
		{name: "41 emoji", raw: strings.Repeat("🍎", 41), wantErr: true},
		{name: "punctuation only is visible", raw: "?!", want: "?!"},
		{name: "zero-width space", raw: "An\u200Bna", wantErr: true},
		{name: "byte order mark", raw: "\uFEFFAnna", wantErr: true},
		{name: "bidi override", raw: "Anna\u202Eabc", wantErr: true},
		{name: "control character", raw: "Anna\u0007", wantErr: true},
		{name: "null byte", raw: "An\x00na", wantErr: true},
		{name: "invalid UTF-8", raw: "Anna\xff", wantErr: true},
		{name: "emoji with zero-width joiner", raw: family, want: family},
		{name: "name with zero-width non-joiner", raw: persian, want: persian},
		{name: "decomposed accent is kept for the database", raw: "Ame\u0301lie", want: "Ame\u0301lie"},
		{name: "only combining marks", raw: "\u0301\u0308", wantErr: true},
		{name: "only a joiner", raw: "\u200D", wantErr: true},
		// Filler letters render as nothing although they are letters: the
		// usual trick for an invisible name.
		{name: "hangul filler", raw: "\u3164", wantErr: true},
		{name: "two hangul fillers", raw: "\u3164\u3164", wantErr: true},
		{name: "hangul choseong filler", raw: "\u115F", wantErr: true},
		{name: "hangul jungseong filler", raw: "\u1160", wantErr: true},
		{name: "halfwidth hangul filler", raw: "\uFFA0", wantErr: true},
		{name: "filler next to a letter", raw: "Anna\u3164", wantErr: true},
		{name: "combining grapheme joiner", raw: "Anna\u034F", wantErr: true},
		{name: "khmer inherent vowel", raw: "Anna\u17B4", wantErr: true},
		{name: "reserved default ignorable", raw: "Anna\u2065", wantErr: true},
		// Variation selectors are default ignorable too, but emoji need
		// them.
		{name: "emoji with variation selector", raw: "Anna \u2764\uFE0F", want: "Anna \u2764\uFE0F"},
		// Braille blank is not rejected, braille text may contain it, but
		// alone it shows nothing.
		{name: "only braille blank", raw: "\u2800", wantErr: true},
		{name: "only braille blanks", raw: "\u2800\u2800", wantErr: true},
		{name: "braille blank between letters", raw: "Anna\u2800B", want: "Anna\u2800B"},
		{name: "braille pattern is visible", raw: "\u2801", want: "\u2801"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := normalizeDisplayName(tt.raw)

			if tt.wantErr {
				if !errors.Is(err, ErrInvalidDisplayName) {
					t.Fatalf("normalizeDisplayName(%q) error = %v, want %v", tt.raw, err, ErrInvalidDisplayName)
				}
				return
			}
			if err != nil {
				t.Fatalf("normalizeDisplayName(%q) error = %v", tt.raw, err)
			}
			if got != tt.want {
				t.Errorf("normalizeDisplayName(%q) = %q, want %q", tt.raw, got, tt.want)
			}
		})
	}
}

func TestService_SetDisplayName(t *testing.T) {
	tests := []struct {
		name      string
		raw       string
		unknownID bool
		failWith  error
		wantErr   error
		// wantStored is the name the repository gets; empty means no call.
		wantStored string
	}{
		{name: "stores the normalised name", raw: "  Anna   M. ", wantStored: "Anna M."},
		{name: "invalid name never reaches the repository", raw: "   ", wantErr: ErrInvalidDisplayName},
		{name: "unknown user", raw: "Anna", unknownID: true, wantErr: ErrNotFound, wantStored: "Anna"},
		{name: "repository failure", raw: "Anna", failWith: errRepo, wantErr: errRepo, wantStored: "Anna"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo := newFakeRepo()
			pub := &fakePublisher{}
			svc := NewService(repo, pub)
			ctx := context.Background()

			created, err := svc.SignIn(ctx, Identity{Subject: "sub-1", Email: "anna@example.com", Name: "Anna Google"})
			if err != nil {
				t.Fatalf("SignIn() error = %v", err)
			}
			repo.failWith = tt.failWith
			id := created.ID
			if tt.unknownID {
				id = uuid.New()
			}

			got, err := svc.SetDisplayName(ctx, id, tt.raw)

			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("SetDisplayName() error = %v, want %v", err, tt.wantErr)
			}
			switch {
			case tt.wantStored == "" && len(repo.setNames) != 0:
				t.Errorf("repository got %q, want no call", repo.setNames)
			case tt.wantStored != "" && (len(repo.setNames) != 1 || repo.setNames[0] != tt.wantStored):
				t.Errorf("repository got %q, want [%q]", repo.setNames, tt.wantStored)
			}
			if tt.wantErr != nil {
				// Nothing is stored, so nobody must be told.
				if len(pub.changed) != 0 {
					t.Errorf("published %v, want nothing", pub.changed)
				}
				return
			}
			if got.DisplayName != tt.wantStored || !got.DisplayNameSet {
				t.Errorf("got name %q set=%t, want %q set=true", got.DisplayName, got.DisplayNameSet, tt.wantStored)
			}
			if len(pub.changed) != 1 || pub.changed[0] != id {
				t.Errorf("published %v, want [%v]", pub.changed, id)
			}
		})
	}
}

func TestService_ResetDisplayName(t *testing.T) {
	tests := []struct {
		name      string
		unknownID bool
		failWith  error
		wantErr   error
	}{
		{name: "resets and publishes"},
		{name: "unknown user", unknownID: true, wantErr: ErrNotFound},
		{name: "repository failure", failWith: errRepo, wantErr: errRepo},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo := newFakeRepo()
			pub := &fakePublisher{}
			svc := NewService(repo, pub)
			ctx := context.Background()

			created, err := svc.SignIn(ctx, Identity{Subject: "sub-1", Email: "anna@example.com", Name: "Anna"})
			if err != nil {
				t.Fatalf("SignIn() error = %v", err)
			}
			if _, err := svc.SetDisplayName(ctx, created.ID, "Annchen"); err != nil {
				t.Fatalf("SetDisplayName() error = %v", err)
			}
			pub.changed = nil
			repo.failWith = tt.failWith
			id := created.ID
			if tt.unknownID {
				id = uuid.New()
			}

			got, err := svc.ResetDisplayName(ctx, id)

			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("ResetDisplayName() error = %v, want %v", err, tt.wantErr)
			}
			if repo.resetCalls != 1 {
				t.Errorf("repository reset calls = %d, want 1", repo.resetCalls)
			}
			if tt.wantErr != nil {
				if len(pub.changed) != 0 {
					t.Errorf("published %v, want nothing", pub.changed)
				}
				return
			}
			if got.DisplayNameSet {
				t.Error("DisplayNameSet = true, want false")
			}
			if len(pub.changed) != 1 || pub.changed[0] != id {
				t.Errorf("published %v, want [%v]", pub.changed, id)
			}
		})
	}
}

// A nil publisher must work: the seed command passes one.
func TestService_SetDisplayName_nilPublisher(t *testing.T) {
	repo := newFakeRepo()
	svc := NewService(repo, nil)
	ctx := context.Background()

	created, err := svc.SignIn(ctx, Identity{Subject: "sub-1", Email: "anna@example.com", Name: "Anna"})
	if err != nil {
		t.Fatalf("SignIn() error = %v", err)
	}
	if _, err := svc.SetDisplayName(ctx, created.ID, "Annchen"); err != nil {
		t.Errorf("SetDisplayName() error = %v", err)
	}
	if _, err := svc.ResetDisplayName(ctx, created.ID); err != nil {
		t.Errorf("ResetDisplayName() error = %v", err)
	}
}
