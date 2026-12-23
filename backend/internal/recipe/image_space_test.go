package recipe

import (
	"bytes"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func TestSpaceGuard_hasRoom(t *testing.T) {
	const limit = 5 << 30
	for _, tt := range []struct {
		name    string
		minFree uint64
		free    uint64
		err     error
		want    bool
	}{
		{name: "much space", minFree: limit, free: 100 * limit, want: true},
		{name: "exactly the limit", minFree: limit, free: limit, want: true},
		{name: "one byte below", minFree: limit, free: limit - 1},
		{name: "nothing left", minFree: limit},
		{name: "cannot be read", minFree: limit, err: errors.New("broken"), want: true},
		{name: "turned off", minFree: 0, free: 0, want: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			g := spaceGuard{minFree: tt.minFree, free: func() (uint64, error) { return tt.free, tt.err }}
			if got := g.hasRoom(); got != tt.want {
				t.Errorf("hasRoom() = %t, want %t", got, tt.want)
			}
		})
	}
}

// TestSpaceGuard_log: every change is logged at once, but as long as nothing
// changes only one line per hour, however many uploads come. synctest gives
// the test a clock of its own: Sleep returns at once and time.Now moves on.
func TestSpaceGuard_log(t *testing.T) {
	var log bytes.Buffer
	before := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&log, nil)))
	defer slog.SetDefault(before)

	synctest.Test(t, func(t *testing.T) {
		var free uint64
		var err error
		g := spaceGuard{minFree: 10, free: func() (uint64, error) { return free, err }}
		// uploads tries 60 times in an hour and returns the levels logged.
		uploads := func() string {
			log.Reset()
			for range 60 {
				g.hasRoom()
				time.Sleep(time.Minute)
			}
			var levels []string
			for line := range strings.Lines(log.String()) {
				_, rest, _ := strings.Cut(line, "level=")
				level, _, _ := strings.Cut(rest, " ")
				levels = append(levels, level)
			}
			return strings.Join(levels, " ")
		}

		for _, step := range []struct {
			name string
			free uint64
			err  error
			want string
		}{
			{"enough", 10, nil, ""},
			{"too little", 9, nil, "WARN"},
			{"still too little, an hour later", 9, nil, "WARN"},
			{"enough again", 10, nil, "INFO"},
			{"still enough", 10, nil, ""},
			{"too little again", 9, nil, "WARN"},
			{"cannot be read", 0, errors.New("broken"), "ERROR"},
			{"still cannot be read", 0, errors.New("broken"), "ERROR"},
			{"can be read again", 10, nil, "INFO"},
		} {
			free, err = step.free, step.err
			if got := uploads(); got != step.want {
				t.Errorf("%s: logged %q, want %q", step.name, got, step.want)
			}
		}
	})
}

func TestImageDir_freeBytes(t *testing.T) {
	path := filepath.Join(t.TempDir(), "images")
	dir, err := OpenImageDir(path)
	if err != nil {
		t.Fatal(err)
	}
	// The folder was just written to, so there is some space.
	if free, err := dir.freeBytes(); err != nil || free == 0 {
		t.Errorf("freeBytes() = %d, %v; want more than 0", free, err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if _, err := dir.freeBytes(); err == nil {
		t.Error("freeBytes() of a missing folder: no error")
	}
}
