package recipe

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
)

// ImageSize names one of the two files of an image.
type ImageSize string

const (
	// ImageLarge is the file for the recipe page.
	ImageLarge ImageSize = "large"
	// ImagePreview is the file for the cards.
	ImagePreview ImageSize = "preview"
)

const (
	imageSuffix = ".jpg"
	// tmpSuffix marks a file that is not complete yet. The off-site backup
	// leaves these out (deploy/docker-compose.production.yml).
	tmpSuffix = ".tmp"
	// probeName is the file OpenImageDir writes to find out whether it can.
	probeName = "startup-check" + tmpSuffix

	// The backup container reads the files as another user, so everyone may
	// read them. On the host only root gets into the folder of the volume.
	imageFileMode = 0o644
	imageDirMode  = 0o755
)

// ImageDir is the folder with the files of all images, two per image:
// <file ID>-large.jpg and <file ID>-preview.jpg. The server picks the file
// IDs, so a client can never name a file, and a file is never overwritten.
// Only ImageService.DeleteOrphans removes them (ADR 0018); Write removes no
// more than its own temporary file.
type ImageDir struct {
	path string
}

// OpenImageDir returns the folder at path and creates it if it is missing.
// It fails if files cannot be written there: better no server than one that
// loses every upload.
func OpenImageDir(path string) (*ImageDir, error) {
	if err := os.MkdirAll(path, imageDirMode); err != nil {
		return nil, fmt.Errorf("create image folder: %w", err)
	}
	probe := filepath.Join(path, probeName)
	if err := os.WriteFile(probe, []byte("ok"), imageFileMode); err != nil {
		return nil, fmt.Errorf("image folder is not writable: %w", err)
	}
	// If the file is gone already, another server started at the same moment
	// and removed it. Writing worked, and that is the question.
	if err := os.Remove(probe); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("image folder is not writable: %w", err)
	}
	return &ImageDir{path: path}, nil
}

func imageFileName(id uuid.UUID, size ImageSize) string {
	return id.String() + "-" + string(size) + imageSuffix
}

// Write stores both files of a new image. When it returns nil, they are
// complete and on the disk, also after a power cut. After an error, a file
// that was finished before stays for DeleteOrphans.
func (d *ImageDir) Write(id uuid.UUID, large, preview []byte) error {
	if err := d.writeFile(imageFileName(id, ImageLarge), large); err != nil {
		return err
	}
	if err := d.writeFile(imageFileName(id, ImagePreview), preview); err != nil {
		return err
	}
	return d.sync()
}

// writeFile writes under a temporary name and renames at the end. Renaming
// happens in one step, so a file with its final name is always complete.
//
// After an error it removes the temporary file: no row ever points to one,
// and on a full disk the space is needed now, not when DeleteOrphans runs.
func (d *ImageDir) writeFile(name string, data []byte) (err error) {
	final := filepath.Join(d.path, name)
	tmp := final + tmpSuffix
	// Not os.CreateTemp: it makes files only their owner can read. O_EXCL
	// fails if the file exists.
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, imageFileMode)
	if err != nil {
		return err // not removed: if the file exists, it is not ours
	}
	// err is a named result, so this deferred function sees what the
	// function returns and can add to it.
	defer func() {
		if err != nil {
			err = errors.Join(err, os.Remove(tmp))
		}
	}()
	_, err = f.Write(data)
	if err == nil {
		// Write only hands the data to the operating system; Sync waits
		// until it is on the disk.
		err = f.Sync()
	}
	// errors.Join keeps both errors and is nil if both are.
	if err := errors.Join(err, f.Close()); err != nil {
		return err
	}
	return os.Rename(tmp, final)
}

// sync writes the folder itself to the disk: the new names are its content.
func (d *ImageDir) sync() error {
	dir, err := os.Open(d.path)
	if err != nil {
		return err
	}
	return errors.Join(dir.Sync(), dir.Close())
}

// Open opens a file for reading; the caller closes it. The error is
// fs.ErrNotExist if there is no such file.
func (d *ImageDir) Open(id uuid.UUID, size ImageSize) (io.ReadSeekCloser, error) {
	return os.Open(filepath.Join(d.path, imageFileName(id, size)))
}

// read returns a whole file. Put lets in no file above MaxImageBytes, so it
// fits into memory.
func (d *ImageDir) read(id uuid.UUID, size ImageSize) ([]byte, error) {
	return os.ReadFile(filepath.Join(d.path, imageFileName(id, size)))
}

// imageFile is a file found in the folder.
type imageFile struct {
	name string
	// id is the file ID, the zero UUID for a temporary file.
	id uuid.UUID
}

// olderThan lists the files last changed before the given time. Anything
// that does not look like a file of ours is left out, so it is never
// deleted.
func (d *ImageDir) olderThan(before time.Time) ([]imageFile, error) {
	entries, err := os.ReadDir(d.path)
	if err != nil {
		return nil, err
	}
	var out []imageFile
	for _, entry := range entries {
		id, ok := parseImageFileName(entry.Name())
		if !ok || !entry.Type().IsRegular() {
			continue
		}
		info, err := entry.Info()
		if errors.Is(err, fs.ErrNotExist) {
			continue // renamed since ReadDir: an upload just finished
		}
		if err != nil {
			return nil, err
		}
		if info.ModTime().Before(before) {
			out = append(out, imageFile{name: entry.Name(), id: id})
		}
	}
	return out, nil
}

// parseImageFileName returns the file ID in the name, the zero UUID for a
// temporary file. ok is false if the name is not one of ours.
func parseImageFileName(name string) (id uuid.UUID, ok bool) {
	if name == probeName {
		return uuid.Nil, true
	}
	final, isTmp := strings.CutSuffix(name, tmpSuffix)
	base, isImage := strings.CutSuffix(final, imageSuffix)
	if !isImage {
		return uuid.Nil, false
	}
	idText, isLarge := strings.CutSuffix(base, "-"+string(ImageLarge))
	if !isLarge {
		var isPreview bool
		if idText, isPreview = strings.CutSuffix(base, "-"+string(ImagePreview)); !isPreview {
			return uuid.Nil, false
		}
	}
	id, err := uuid.Parse(idText)
	if err != nil {
		return uuid.Nil, false
	}
	if isTmp {
		return uuid.Nil, true
	}
	return id, true
}

// remove deletes a file olderThan returned. A file that is gone already is
// fine: two servers may clean up at once. false means it was gone.
func (d *ImageDir) remove(f imageFile) (bool, error) {
	err := os.Remove(filepath.Join(d.path, f.name))
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	return err == nil, err
}
