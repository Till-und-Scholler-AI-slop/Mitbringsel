package seed

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"

	"tuolino/internal/recipe"
)

// imageSpec describes the picture of a seed recipe. The pictures are drawn
// and not stored as files, so the repository needs no photos.
type imageSpec struct {
	// Width and Height are the size of the large file.
	Width, Height int
	Table, Food   color.RGBA
	Crop          recipe.Crop
}

// The radii of the plate and of the food on it, as a part of the short side.
const (
	plateRadius = 0.42
	rimRadius   = 0.36
	foodRadius  = 0.27
)

// files returns the picture in the two sizes the app would send. The encoder
// of the standard library writes no metadata.
func (s imageSpec) files() (large, preview []byte, err error) {
	if large, err = encode(s.draw(s.Width, s.Height)); err != nil {
		return nil, nil, err
	}
	scale := min(1, float64(recipe.MaxPreviewSide)/float64(max(s.Width, s.Height)))
	preview, err = encode(s.draw(int(float64(s.Width)*scale+0.5), int(float64(s.Height)*scale+0.5)))
	return large, preview, err
}

// draw paints a plate with food on a table. The table gets darker towards
// the bottom right, so one can see which part of the picture is shown.
func (s imageSpec) draw(width, height int) image.Image {
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	short := float64(min(width, height))
	for y := range height {
		for x := range width {
			dx, dy := (float64(x)-float64(width)/2)/short, (float64(y)-float64(height)/2)/short
			c := shade(s.Table, 1-0.6*float64(x+y)/float64(width+height))
			// Compared squared, which saves the square root.
			switch d := dx*dx + dy*dy; {
			case d < foodRadius*foodRadius:
				c = s.Food
			case d < rimRadius*rimRadius:
				c = color.RGBA{R: 250, G: 248, B: 243, A: 255}
			case d < plateRadius*plateRadius:
				c = color.RGBA{R: 226, G: 222, B: 212, A: 255}
			}
			img.SetRGBA(x, y, c)
		}
	}
	return img
}

func shade(c color.RGBA, f float64) color.RGBA {
	return color.RGBA{R: uint8(float64(c.R) * f), G: uint8(float64(c.G) * f), B: uint8(float64(c.B) * f), A: 255}
}

func encode(img image.Image) ([]byte, error) {
	var buf bytes.Buffer
	err := jpeg.Encode(&buf, img, nil)
	return buf.Bytes(), err
}
