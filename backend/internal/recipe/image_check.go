package recipe

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"image"
	"image/jpeg"
)

// Limits of the two files of an image. The contract of putRecipeImage names
// the same ones.
const (
	// MaxImageBytes is the largest size of one file.
	MaxImageBytes = 1 << 20 // 1 MiB
	// MaxLargeSide and MaxPreviewSide cap the longest side in pixels.
	MaxLargeSide   = 1600
	MaxPreviewSide = 640
	// A JPEG sends its picture in one or more passes, the scans. Every scan
	// makes the decoder walk over the whole picture, and an empty one takes
	// only a few bytes, so without a limit a small file could keep the
	// server busy for a long time.
	//
	// maxProgressiveScans is for progressive files, which get sharper with
	// every scan. Encoders use 10 to 18.
	maxProgressiveScans = 32
	// maxSequentialScans is for all others. Each colour component is in
	// exactly one scan, and there are at most four; encoders put them all
	// into one. The decoder of the standard library takes any number and
	// computes all pixels again each time, which makes a scan several times
	// as expensive as a progressive one.
	maxSequentialScans = 4
)

// The second byte of the JPEG markers this file has to know; the first is
// always 0xFF (ITU T.81, table B.1).
const (
	markerPrefix = 0xFF
	markerSOI    = 0xD8 // start of image
	markerEOI    = 0xD9 // end of image
	markerSOF0   = 0xC0 // frame header with the size: baseline
	markerSOF1   = 0xC1 // extended
	markerSOF2   = 0xC2 // progressive
	markerDHT    = 0xC4 // Huffman tables
	markerDQT    = 0xDB // quantisation tables
	markerDRI    = 0xDD // restart interval
	markerSOS    = 0xDA // start of a scan, the picture data follows
	markerRST0   = 0xD0 // restart markers inside the picture data
	markerRST7   = 0xD7
	markerAPP0   = 0xE0 // JFIF
	markerAPP2   = 0xE2 // colour profile
	markerAPP14  = 0xEE // Adobe
)

// The payload of a JFIF segment without a thumbnail and of an Adobe segment
// always has the same length. A longer one carries something else, such as a
// second, small picture.
const (
	jfifPayloadLength  = 14
	adobePayloadLength = 12
)

// checkImage checks the two files of an upload and returns the size of the
// large one. Every failure is ErrImageInvalid with the reason.
//
// The cheap checks come first. Decoding is the only proof that a file is
// complete, but it needs memory for every pixel, so it only runs once the
// size is known to be small.
func checkImage(large, preview []byte) (width, height int, err error) {
	l, err := checkImageHeader(large, MaxLargeSide)
	if err != nil {
		return 0, 0, fmt.Errorf("%w: large: %w", ErrImageInvalid, err)
	}
	p, err := checkImageHeader(preview, MaxPreviewSide)
	if err != nil {
		return 0, 0, fmt.Errorf("%w: preview: %w", ErrImageInvalid, err)
	}
	if !sameAspectRatio(l, p) {
		return 0, 0, fmt.Errorf("%w: large is %dx%d, preview %dx%d: different aspect ratios",
			ErrImageInvalid, l.Width, l.Height, p.Width, p.Height)
	}
	for _, data := range [][]byte{large, preview} {
		if _, err := jpeg.Decode(bytes.NewReader(data)); err != nil {
			return 0, 0, fmt.Errorf("%w: decode: %w", ErrImageInvalid, err)
		}
	}
	return l.Width, l.Height, nil
}

// checkImageHeader checks everything about a file that needs no decoding.
func checkImageHeader(data []byte, maxSide int) (image.Config, error) {
	if len(data) > MaxImageBytes {
		return image.Config{}, fmt.Errorf("%d bytes, more than %d", len(data), MaxImageBytes)
	}
	if err := checkSegments(data); err != nil {
		return image.Config{}, err
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return image.Config{}, err
	}
	if min(cfg.Width, cfg.Height) < 1 || max(cfg.Width, cfg.Height) > maxSide {
		return image.Config{}, fmt.Errorf("%dx%d pixels, want 1 to %d per side", cfg.Width, cfg.Height, maxSide)
	}
	return cfg, nil
}

// sameAspectRatio reports whether the short side of the preview is within
// 1 px of what the large file asks for. For a landscape picture that is
// |w*H/W - h| <= 1; multiplied by W it needs no floating point.
func sameAspectRatio(large, preview image.Config) bool {
	diff := preview.Width*large.Height - preview.Height*large.Width
	return max(diff, -diff) <= max(large.Width, large.Height)
}

// checkSegments walks through the segments of a JPEG and refuses every one
// that is not needed to show the picture, because a photo can tell in many
// places where it was taken: EXIF and XMP (APP1), IPTC (APP13), comments, or
// bytes after the end. The decoder of the standard library skips all of
// these without a word.
//
// A list of what is allowed, not of what is forbidden: an unknown segment is
// refused, too.
func checkSegments(data []byte) error {
	rest, ok := bytes.CutPrefix(data, []byte{markerPrefix, markerSOI})
	if !ok {
		return fmt.Errorf("not a JPEG")
	}
	frames, scans, maxScans := 0, 0, maxSequentialScans
	for {
		// A marker may be preceded by any number of fill bytes 0xFF.
		for len(rest) > 2 && rest[0] == markerPrefix && rest[1] == markerPrefix {
			rest = rest[1:]
		}
		if len(rest) < 2 || rest[0] != markerPrefix {
			return fmt.Errorf("no marker where a segment has to start")
		}
		marker := rest[1]
		rest = rest[2:]
		if marker == markerEOI {
			if len(rest) > 0 {
				return fmt.Errorf("%d bytes after the end of the image", len(rest))
			}
			if frames != 1 {
				return fmt.Errorf("%d frame headers, want 1", frames)
			}
			return nil
		}

		// Two bytes with the length, which counts itself, then the payload.
		if len(rest) < 2 {
			return fmt.Errorf("segment 0x%X is cut off", marker)
		}
		length := int(binary.BigEndian.Uint16(rest))
		if length < 2 || length > len(rest) {
			return fmt.Errorf("segment 0x%X is cut off", marker)
		}
		if !allowedSegment(marker, rest[2:length]) {
			return fmt.Errorf("segment 0x%X is not allowed", marker)
		}
		rest = rest[length:]

		switch marker {
		case markerSOF0, markerSOF1:
			frames++
		case markerSOF2:
			frames++
			maxScans = maxProgressiveScans
		case markerSOS:
			if scans++; scans > maxScans {
				return fmt.Errorf("more than %d scans", maxScans)
			}
			rest = skipScanData(rest)
		}
	}
}

func allowedSegment(marker byte, payload []byte) bool {
	switch marker {
	case markerSOF0, markerSOF1, markerSOF2, markerDHT, markerDQT, markerDRI, markerSOS:
		return true
	case markerAPP0:
		return len(payload) == jfifPayloadLength && bytes.HasPrefix(payload, []byte("JFIF\x00"))
	case markerAPP2:
		return bytes.HasPrefix(payload, []byte("ICC_PROFILE\x00"))
	case markerAPP14:
		return len(payload) == adobePayloadLength && bytes.HasPrefix(payload, []byte("Adobe"))
	default:
		return false
	}
}

// skipScanData returns data from the first marker after the picture data on.
// The picture data has no length. In it, 0xFF is only followed by 0x00 (a
// real 0xFF) or by a restart marker.
func skipScanData(data []byte) []byte {
	for i := 0; i+1 < len(data); i++ {
		if data[i] != markerPrefix {
			continue
		}
		next := data[i+1]
		if next != 0x00 && (next < markerRST0 || next > markerRST7) {
			return data[i:]
		}
	}
	return nil
}
