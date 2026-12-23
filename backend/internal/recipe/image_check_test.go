package recipe

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
)

// SampleJPEG returns a picture of this size. Like ContractEnum it is exported
// for the tests of package recipe_test.
func SampleJPEG(t testing.TB, width, height int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := range height {
		for x := range width {
			img.SetRGBA(x, y, color.RGBA{R: uint8(x), G: uint8(y), B: uint8(x * y), A: 255})
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, nil); err != nil {
		t.Fatalf("encode test image: %v", err)
	}
	return buf.Bytes()
}

// segment builds one JPEG segment with its length.
func segment(marker byte, payload string) []byte {
	n := len(payload) + 2
	return append([]byte{markerPrefix, marker, byte(n >> 8), byte(n)}, payload...)
}

// afterSOI returns the file with something put right behind its start, where
// cameras and browsers write metadata.
func afterSOI(file, insert []byte) []byte {
	return slices.Concat(file[:2], insert, file[2:])
}

func TestCheckImage(t *testing.T) {
	large, preview := SampleJPEG(t, 1600, 1067), SampleJPEG(t, 640, 427)

	t.Run("returns the size of the large file", func(t *testing.T) {
		width, height, err := checkImage(large, preview)
		if err != nil || width != 1600 || height != 1067 {
			t.Errorf("checkImage() = %d, %d, %v; want 1600, 1067", width, height, err)
		}
	})

	t.Run("a progressive file", func(t *testing.T) {
		progressive, err := os.ReadFile("testdata/progressive-32x24.jpg")
		if err != nil {
			t.Fatal(err)
		}
		if _, _, err := checkImage(progressive, progressive); err != nil {
			t.Errorf("checkImage() error = %v", err)
		}
	})

	jfif := "JFIF\x00\x01\x02\x00\x00\x01\x00\x01\x00\x00"
	adobe := "Adobe\x00\x64\x00\x00\x00\x00\x01"
	for _, tc := range []struct {
		name   string
		insert []byte
		ok     bool
	}{
		{"JFIF", segment(0xE0, jfif), true},
		{"colour profile", segment(0xE2, "ICC_PROFILE\x00\x01\x01profile"), true},
		{"Adobe", segment(0xEE, adobe), true},
		{"fill bytes before a segment", append([]byte{0xFF, 0xFF}, segment(0xE0, jfif)...), true},

		{"EXIF", segment(0xE1, "Exif\x00\x00II*\x00GPS"), false},
		// What Safari writes into every JPEG of a canvas (ADR 0018).
		{"empty EXIF", segment(0xE1, "Exif\x00\x00"), false},
		{"XMP", segment(0xE1, "http://ns.adobe.com/xap/1.0/\x00<x/>"), false},
		{"IPTC", segment(0xED, "Photoshop 3.0\x008BIM"), false},
		{"comment", segment(0xFE, "Berlin"), false},
		{"empty comment", segment(0xFE, ""), false},
		{"second picture (MPF)", segment(0xE2, "MPF\x00"), false},
		{"JFIF with a thumbnail", segment(0xE0, jfif[:12]+"\x01\x01RGB"), false},
		{"JFIF extension", segment(0xE0, "JFXX\x00\x10"), false},
		{"unknown APP0", segment(0xE0, "Ocad$Rev"), false},
		{"longer Adobe", segment(0xEE, adobe+"Berlin"), false},
		{"unknown segment", segment(0xEB, "HDR"), false},
		{"bytes between segments", []byte("Berlin"), false},
		{"EXIF behind something allowed", append(segment(0xE0, jfif), segment(0xE1, "Exif\x00\x00")...), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// In both files: a check of only the large one would not do.
			for _, files := range [][2][]byte{
				{afterSOI(large, tc.insert), preview},
				{large, afterSOI(preview, tc.insert)},
			} {
				_, _, err := checkImage(files[0], files[1])
				if tc.ok && err != nil {
					t.Errorf("checkImage() error = %v, want none", err)
				}
				if !tc.ok && !errors.Is(err, ErrImageInvalid) {
					t.Errorf("checkImage() error = %v, want %v", err, ErrImageInvalid)
				}
			}
		})
	}

	t.Run("bytes after the end", func(t *testing.T) {
		for _, extra := range []string{"\x00", "Berlin", string(preview)} {
			if _, _, err := checkImage(append(slices.Clone(large), extra...), preview); !errors.Is(err, ErrImageInvalid) {
				t.Errorf("%d bytes: error = %v, want %v", len(extra), err, ErrImageInvalid)
			}
		}
	})

	// A comment behind the picture data, in front of the end marker.
	t.Run("comment after the picture data", func(t *testing.T) {
		end := len(large) - 2
		file := slices.Concat(large[:end], segment(0xFE, "Berlin"), large[end:])
		if _, _, err := checkImage(file, preview); !errors.Is(err, ErrImageInvalid) {
			t.Errorf("error = %v, want %v", err, ErrImageInvalid)
		}
	})

	t.Run("half a file, at every cut", func(t *testing.T) {
		small := SampleJPEG(t, 32, 24)
		for n := range small {
			if _, _, err := checkImage(small[:n], small); !errors.Is(err, ErrImageInvalid) {
				t.Fatalf("first %d of %d bytes: error = %v, want %v", n, len(small), err, ErrImageInvalid)
			}
		}
	})

	// The end marker alone does not make a file complete; only decoding
	// finds this one. In both files, so both have to be decoded.
	t.Run("half a file with an end marker", func(t *testing.T) {
		half := func(file []byte) []byte {
			out := append(slices.Clone(file[:len(file)/2]), markerPrefix, markerEOI)
			if err := checkSegments(out); err != nil {
				t.Fatalf("checkSegments() error = %v, want the decoder to find it", err)
			}
			return out
		}
		if _, _, err := checkImage(half(large), preview); !errors.Is(err, ErrImageInvalid) {
			t.Errorf("large: error = %v, want %v", err, ErrImageInvalid)
		}
		if _, _, err := checkImage(large, half(preview)); !errors.Is(err, ErrImageInvalid) {
			t.Errorf("preview: error = %v, want %v", err, ErrImageInvalid)
		}
	})

	for name, file := range map[string][]byte{
		"empty":            {},
		"PNG":              []byte("\x89PNG\r\n\x1a\n"),
		"HTML":             []byte("<html><script>alert(1)</script>"),
		"only the markers": {0xFF, 0xD8, 0xFF, 0xD9},
		"over 1 MiB":       slices.Concat(large[:2], bytes.Repeat(segment(0xE0, jfif), MaxImageBytes/18+1), large[2:]),
	} {
		t.Run(name, func(t *testing.T) {
			if _, _, err := checkImage(file, preview); !errors.Is(err, ErrImageInvalid) {
				t.Errorf("large: error = %v, want %v", err, ErrImageInvalid)
			}
			if _, _, err := checkImage(large, file); !errors.Is(err, ErrImageInvalid) {
				t.Errorf("preview: error = %v, want %v", err, ErrImageInvalid)
			}
		})
	}

	// A header can claim any size. Decoding 65535 x 65535 px would need
	// gigabytes, so this must fail before.
	t.Run("a forged size", func(t *testing.T) {
		file := slices.Clone(large)
		sof := bytes.Index(file, []byte{markerPrefix, markerSOF0})
		copy(file[sof+5:], []byte{0xFF, 0xFF, 0xFF, 0xFF})
		_, _, err := checkImage(file, preview)
		if !errors.Is(err, ErrImageInvalid) || !strings.Contains(err.Error(), "65535x65535") {
			t.Errorf("error = %v, want one about the size", err)
		}
	})
}

func TestCheckImage_sizes(t *testing.T) {
	for _, tc := range []struct {
		name           string
		lw, lh, pw, ph int
		ok             bool
	}{
		{"landscape", 1600, 1067, 640, 427, true},
		{"portrait", 1067, 1600, 427, 640, true},
		{"square", 1600, 1600, 640, 640, true},
		{"small, not enlarged", 300, 200, 300, 200, true},
		{"narrow panorama", 1600, 1, 640, 1, true},
		{"1 px off by rounding", 1600, 1067, 640, 426, true},
		{"large too wide", 1601, 1067, 640, 427, false},
		{"large too high", 1067, 1601, 427, 640, false},
		{"preview too large", 1600, 1067, 641, 427, false},
		{"3 px off", 1600, 1067, 640, 424, false},
		{"turned by 90 degrees", 1600, 1067, 427, 640, false},
		{"another picture", 1600, 1600, 640, 427, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, _, err := checkImage(SampleJPEG(t, tc.lw, tc.lh), SampleJPEG(t, tc.pw, tc.ph))
			if tc.ok && err != nil {
				t.Errorf("error = %v, want none", err)
			}
			if !tc.ok && !errors.Is(err, ErrImageInvalid) {
				t.Errorf("error = %v, want %v", err, ErrImageInvalid)
			}
		})
	}
}

// TestCheckSegments_scans: a scan of a few bytes makes the decoder walk over
// the whole picture, so their number is limited before decoding. Only a
// progressive file may have many.
func TestCheckSegments_scans(t *testing.T) {
	file := func(frame byte, scans int) []byte {
		out := append([]byte{markerPrefix, markerSOI}, segment(frame, "size")...)
		for range scans {
			out = append(out, segment(markerSOS, "header")...)
			out = append(out, 0x01, 0xFF, 0x00, 0xFF, 0xD0, 0x02) // data with an escaped 0xFF and a restart
		}
		return append(out, markerPrefix, markerEOI)
	}
	for _, tc := range []struct {
		name  string
		frame byte
		most  int
	}{
		{"baseline", markerSOF0, 4},
		{"extended", markerSOF1, 4},
		{"progressive", markerSOF2, 32},
	} {
		if err := checkSegments(file(tc.frame, tc.most)); err != nil {
			t.Errorf("%s, %d scans: error = %v, want none", tc.name, tc.most, err)
		}
		if err := checkSegments(file(tc.frame, tc.most+1)); err == nil {
			t.Errorf("%s, %d scans: no error", tc.name, tc.most+1)
		}
	}
}

// TestImageService_check_oneAtATime: while one image is being checked, the
// next one waits, and it gives up when its client is gone.
func TestImageService_check_oneAtATime(t *testing.T) {
	file := SampleJPEG(t, 32, 24)
	in := NewImage{Large: file, Preview: file}
	svc := NewImageService(nil, nil, 0)
	gone, cancel := context.WithCancel(context.Background())
	cancel()

	svc.checks <- struct{}{} // another upload is being checked
	if _, _, err := svc.check(gone, in); !errors.Is(err, context.Canceled) {
		t.Errorf("check() next to another one: error = %v, want %v", err, context.Canceled)
	}
	<-svc.checks

	// Twice: a check gives its place back.
	for range 2 {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		if _, _, err := svc.check(ctx, in); err != nil {
			t.Errorf("check() alone: error = %v", err)
		}
		cancel()
	}
}

func TestCheckSegments_frames(t *testing.T) {
	one := segment(markerSOF0, "size")
	for name, frames := range map[string][]byte{"none": nil, "two": slices.Concat(one, one)} {
		if err := checkSegments(slices.Concat([]byte{0xFF, 0xD8}, frames, []byte{0xFF, 0xD9})); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}
