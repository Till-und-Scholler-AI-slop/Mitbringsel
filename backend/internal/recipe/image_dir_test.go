package recipe

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestImageDir(t *testing.T) {
	path := filepath.Join(t.TempDir(), "data", "images")
	dir, err := OpenImageDir(path)
	if err != nil {
		t.Fatalf("OpenImageDir() of a missing folder: %v", err)
	}
	requireFiles := func(t *testing.T, want ...string) {
		t.Helper()
		entries, err := os.ReadDir(path)
		if err != nil {
			t.Fatal(err)
		}
		if len(entries) != len(want) {
			t.Fatalf("files = %v, want %v", entries, want)
		}
		for i, e := range entries {
			if e.Name() != want[i] {
				t.Errorf("file %d = %s, want %s", i, e.Name(), want[i])
			}
		}
	}
	requireFiles(t) // the startup check leaves nothing behind

	id := uuid.New()
	if err := dir.Write(id, []byte("the large one"), []byte("the preview")); err != nil {
		t.Fatalf("Write() error = %v", err)
	}
	names := []string{id.String() + "-large.jpg", id.String() + "-preview.jpg"}
	requireFiles(t, names...)

	t.Run("the backup may read the files", func(t *testing.T) {
		for _, name := range names {
			info, err := os.Stat(filepath.Join(path, name))
			if err != nil {
				t.Fatal(err)
			}
			if info.Mode().Perm() != 0o644 {
				t.Errorf("%s: mode = %v, want 0644", name, info.Mode().Perm())
			}
		}
	})

	t.Run("reads back what was written", func(t *testing.T) {
		for size, want := range map[ImageSize]string{ImageLarge: "the large one", ImagePreview: "the preview"} {
			f, err := dir.Open(id, size)
			if err != nil {
				t.Fatalf("Open(%s) error = %v", size, err)
			}
			got, err := io.ReadAll(f)
			_ = f.Close()
			if err != nil || string(got) != want {
				t.Errorf("%s = %q, %v; want %q", size, got, err, want)
			}
		}
		if _, err := dir.Open(uuid.New(), ImageLarge); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("Open() of an unknown file: error = %v, want %v", err, fs.ErrNotExist)
		}
	})

	// A file that is being written keeps its .tmp name, so nobody can read it
	// and the backup leaves it out. Here it belongs to somebody else.
	t.Run("a temporary file in the way", func(t *testing.T) {
		broken := uuid.New()
		tmp := filepath.Join(path, imageFileName(broken, ImagePreview)+tmpSuffix)
		if err := os.WriteFile(tmp, []byte("half"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := dir.Write(broken, []byte("a"), []byte("b")); !errors.Is(err, fs.ErrExist) {
			t.Errorf("Write() error = %v, want %v", err, fs.ErrExist)
		}
		if _, err := dir.Open(broken, ImagePreview); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("Open() error = %v, want %v", err, fs.ErrNotExist)
		}
		if _, err := os.Stat(tmp); err != nil {
			t.Errorf("the file of somebody else: %v, want it untouched", err)
		}
	})

	// A folder with the final name makes the last step fail, renaming.
	t.Run("a failed write removes its temporary file", func(t *testing.T) {
		broken := uuid.New()
		final := filepath.Join(path, imageFileName(broken, ImagePreview))
		if err := os.Mkdir(final, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := dir.Write(broken, []byte("a"), []byte("b")); err == nil {
			t.Error("Write() error = nil, want one")
		}
		if _, err := os.Stat(final + tmpSuffix); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("temporary file: %v, want %v", err, fs.ErrNotExist)
		}
	})
}

// TestOpenImageDir_together: servers that start at the same moment use the
// same file for their check, and one removes it before the other.
func TestOpenImageDir_together(t *testing.T) {
	path := t.TempDir()
	const servers, rounds = 8, 100
	for range rounds {
		errs := make([]error, servers)
		var wg sync.WaitGroup
		for i := range servers {
			wg.Go(func() { _, errs[i] = OpenImageDir(path) })
		}
		wg.Wait()
		if err := errors.Join(errs...); err != nil {
			t.Fatalf("OpenImageDir() error = %v", err)
		}
	}
}

func TestOpenImageDir_notWritable(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("root may write everywhere")
	}
	readOnly := filepath.Join(t.TempDir(), "readonly")
	if err := os.Mkdir(readOnly, 0o555); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(t.TempDir(), "file")
	if err := os.WriteFile(file, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	for name, path := range map[string]string{
		"read-only folder":        readOnly,
		"missing in a read-only":  filepath.Join(readOnly, "images"),
		"a file and not a folder": file,
	} {
		if _, err := OpenImageDir(path); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}

func TestImageDir_olderThan(t *testing.T) {
	path := t.TempDir()
	dir, err := OpenImageDir(path)
	if err != nil {
		t.Fatal(err)
	}
	id := uuid.New()
	now := time.Now()
	for name, age := range map[string]time.Duration{
		id.String() + "-large.jpg":                2 * time.Hour,
		id.String() + "-preview.jpg":              30 * time.Minute, // too young
		uuid.NewString() + "-large.jpg.tmp":       2 * time.Hour,
		probeName:                                 2 * time.Hour,
		uuid.NewString() + "-preview.jpg.tmp":     time.Minute, // too young
		"notes.txt":                               2 * time.Hour,
		"photo.jpg":                               2 * time.Hour,
		"holiday-large.jpg":                       2 * time.Hour,
		id.String() + "-medium.jpg":               2 * time.Hour,
		id.String() + "-large.jpg.bak":            2 * time.Hour,
		".restic-" + id.String() + "-large.jpg.x": 2 * time.Hour,
	} {
		file := filepath.Join(path, name)
		if err := os.WriteFile(file, nil, 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(file, now, now.Add(-age)); err != nil {
			t.Fatal(err)
		}
	}
	// A folder with the name of an image is not one of our files either.
	if err := os.Mkdir(filepath.Join(path, uuid.NewString()+"-large.jpg"), 0o755); err != nil {
		t.Fatal(err)
	}

	files, err := dir.olderThan(now.Add(-time.Hour))
	if err != nil {
		t.Fatalf("olderThan() error = %v", err)
	}
	var images, temporary int
	for _, f := range files {
		switch f.id {
		case id:
			images++
		case uuid.Nil:
			temporary++
		default:
			t.Errorf("unexpected file %s", f.name)
		}
	}
	if images != 1 || temporary != 2 {
		t.Errorf("olderThan() = %d images and %d temporary files, want 1 and 2 (%v)", images, temporary, files)
	}
}
