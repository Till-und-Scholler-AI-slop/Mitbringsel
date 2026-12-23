package recipe

import (
	"log/slog"
	"sync"
	"syscall"
	"time"
)

// spaceWarnInterval is how often a spaceGuard repeats a log line while
// nothing changes. Users try again and again, and one line per try would
// push everything else out of the rotated log.
const spaceWarnInterval = time.Hour

// spaceGuard refuses new images while the disk is nearly full (#557). The
// database is on the same disk and stops working without space, so images
// have to stop earlier.
type spaceGuard struct {
	// minFree is how many bytes have to be free; 0 turns the guard off.
	minFree uint64
	// free returns the free bytes. A field, so that tests need no full disk.
	free func() (uint64, error)

	// Requests run at the same time; the mutex protects the fields below.
	mu sync.Mutex
	// refused and failed are when each problem was logged last, the zero
	// time if it is not there (any more).
	refused, failed time.Time
}

// hasRoom reports whether a new image may be written.
//
// If the free space cannot be read, the answer is yes: the guard is only a
// precaution, and "no space" would be a guess that keeps every image out
// until somebody looks. If the disk really has a problem, writing the files
// fails right after and nothing is lost.
func (g *spaceGuard) hasRoom() bool {
	if g.minFree == 0 {
		return true
	}
	free, err := g.free()

	g.mu.Lock()
	defer g.mu.Unlock()
	if err != nil {
		if isDue(&g.failed) {
			slog.Error("recipe images: cannot read the free disk space, new images are accepted without the check", "error", err)
		}
		return true
	}
	g.failed = time.Time{}
	if free < g.minFree {
		if isDue(&g.refused) {
			slog.Warn("recipe images: the disk is nearly full, new images are refused", "free_bytes", free, "min_free_bytes", g.minFree)
		}
		return false
	}
	if !g.refused.IsZero() {
		slog.Info("recipe images: enough disk space again, new images are accepted", "free_bytes", free)
		g.refused = time.Time{}
	}
	return true
}

// isDue reports whether a problem has to be logged now, and notes the time
// if so.
func isDue(last *time.Time) bool {
	if !last.IsZero() && time.Since(*last) < spaceWarnInterval {
		return false
	}
	*last = time.Now()
	return true
}

// freeBytes returns how much space is left on the disk of the folder.
// Bavail leaves out the blocks only root may use: neither this server nor
// PostgreSQL runs as root.
func (d *ImageDir) freeBytes() (uint64, error) {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(d.path, &stat); err != nil {
		return 0, err
	}
	// Bsize has another type on macOS than on Linux.
	return stat.Bavail * uint64(stat.Bsize), nil
}
