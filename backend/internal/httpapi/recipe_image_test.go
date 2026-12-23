package httpapi

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"tuolino/internal/config"
	"tuolino/internal/httpapi/apigen"
	"tuolino/internal/recipe"
)

func (f *fakeRecipes) state() (recipe.ImageState, error) {
	if f.err != nil {
		return recipe.ImageState{}, f.err
	}
	return f.imageState, nil
}

func (f *fakeRecipes) Put(_ context.Context, actor, id uuid.UUID, in recipe.NewImage) (recipe.ImageState, error) {
	f.record("Put %s %s %d", actor, id, in.BaseSeq)
	f.gotImage = in
	return f.state()
}

func (f *fakeRecipes) SetCrop(_ context.Context, actor, id, imageID uuid.UUID, baseSeq int64, crop recipe.Crop) (recipe.ImageState, error) {
	f.record("SetCrop %s %s %s %d", actor, id, imageID, baseSeq)
	f.gotCrop = crop
	return f.state()
}

func (f *fakeRecipes) Remove(_ context.Context, actor, id uuid.UUID, baseSeq int64) (recipe.ImageState, error) {
	f.record("Remove %s %s %d", actor, id, baseSeq)
	return f.state()
}

// readSeekNopCloser adds a Close that does nothing.
type readSeekNopCloser struct{ io.ReadSeeker }

func (readSeekNopCloser) Close() error { return nil }

func (f *fakeRecipes) Open(_ context.Context, actor, id, imageID uuid.UUID, size recipe.ImageSize) (recipe.ImageContent, error) {
	f.record("Open %s %s %s %s", actor, id, imageID, size)
	if f.err != nil {
		return recipe.ImageContent{}, f.err
	}
	return recipe.ImageContent{
		ReadSeekCloser: readSeekNopCloser{strings.NewReader(f.imageFile)},
		Version:        "version-" + string(size),
	}, nil
}

// deadlineRecorder lets http.ResponseController set a deadline, which a
// recorder alone does not support. The deadline itself is tested with a real
// connection below.
type deadlineRecorder struct{ *httptest.ResponseRecorder }

func (deadlineRecorder) SetReadDeadline(time.Time) error { return nil }

const uploadBoundary = "test-boundary"

// contentTypeOf returns the Content-Type a client would send with the body.
func contentTypeOf(body string) string {
	if strings.HasPrefix(body, "--"+uploadBoundary) {
		return "multipart/form-data; boundary=" + uploadBoundary
	}
	return "application/json"
}

type uploadPart struct{ name, content string }

// multipartBody builds the body by hand: mime/multipart picks a random
// boundary, and these tests also need broken bodies.
func multipartBody(parts ...uploadPart) string {
	var b strings.Builder
	for _, p := range parts {
		fmt.Fprintf(&b, "--%s\r\nContent-Disposition: form-data; name=%q; filename=\"blob\"\r\n\r\n%s\r\n", uploadBoundary, p.name, p.content)
	}
	fmt.Fprintf(&b, "--%s--\r\n", uploadBoundary)
	return b.String()
}

var (
	uploadMeta  = fmt.Sprintf(`{"id":%q,"baseSeq":9,"focusX":0.25,"focusY":0.75,"zoom":1.5}`, testImageID)
	setCropBody = fmt.Sprintf(`{"imageId":%q,"baseSeq":9,"focusX":0.25,"focusY":0.75,"zoom":1.5}`, testImageID)
)

func uploadBody() string {
	return multipartBody(uploadPart{"meta", uploadMeta}, uploadPart{"large", "LARGE"}, uploadPart{"preview", "PREVIEW"})
}

func recipeImagePathFor() string     { return recipePathFor() + "/image" }
func recipeImageCropPathFor() string { return recipeImagePathFor() + "/crop" }
func recipeImageFilePathFor(size string) string {
	return recipePathFor() + "/images/" + testImageID.String() + "/" + size
}

// recipeImageRoutes are the routes of the image with a body that gets
// through to the service.
func recipeImageRoutes() []recipeRoute {
	return []recipeRoute{
		{http.MethodPut, recipeImagePathFor(), uploadBody()},
		{http.MethodDelete, recipeImagePathFor() + "?baseSeq=9", ""},
		{http.MethodPut, recipeImageCropPathFor(), setCropBody},
		{http.MethodGet, recipeImageFilePathFor("large"), ""},
	}
}

func TestRecipeImageChanges(t *testing.T) {
	wantCalls := []string{
		fmt.Sprintf("Put %s %s 9", testUserID, testRecipeID),
		fmt.Sprintf("Remove %s %s 9", testUserID, testRecipeID),
		fmt.Sprintf("SetCrop %s %s %s 9", testUserID, testRecipeID, testImageID),
	}
	crop := recipe.Crop{FocusX: 0.25, FocusY: 0.75, Zoom: 1.5}
	for i, route := range recipeImageRoutes()[:3] {
		t.Run(route.method+" "+route.path, func(t *testing.T) {
			recipes := &fakeRecipes{imageState: recipe.ImageState{Image: testRecipeImage(), Seq: 11}}

			rec := recipeRequest(t, recipes, route.method, route.path, route.body)

			if rec.Code != http.StatusOK || !reflect.DeepEqual(recipes.calls, wantCalls[i:i+1]) {
				t.Fatalf("status = %d, calls = %q; want 200 and %q (body %s)", rec.Code, recipes.calls, wantCalls[i], rec.Body)
			}
			var got apigen.RecipeImageState
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatalf("decode body %s: %v", rec.Body, err)
			}
			if want := (apigen.RecipeImageState{Image: wantRecipeImageResponse(), ImageSeq: 11}); !reflect.DeepEqual(got, want) {
				t.Errorf("answer = %+v, want %+v", got, want)
			}
			switch i {
			case 0:
				want := recipe.NewImage{ID: testImageID, BaseSeq: 9, Crop: crop, Large: []byte("LARGE"), Preview: []byte("PREVIEW")}
				if !reflect.DeepEqual(recipes.gotImage, want) {
					t.Errorf("upload = %+v, want %+v", recipes.gotImage, want)
				}
			case 2:
				if recipes.gotCrop != crop {
					t.Errorf("crop = %+v, want %+v", recipes.gotCrop, crop)
				}
			}
		})
	}

	t.Run("no image is null", func(t *testing.T) {
		rec := recipeRequest(t, &fakeRecipes{imageState: recipe.ImageState{Seq: 12}}, http.MethodDelete, recipeImagePathFor()+"?baseSeq=9", "")
		if got := strings.TrimSpace(rec.Body.String()); got != `{"image":null,"imageSeq":12}` {
			t.Errorf("body = %s", got)
		}
	})
}

func TestRecipeImageBadRequests(t *testing.T) {
	requireInvalid := func(t *testing.T, method, path, body string) {
		t.Helper()
		recipes := &fakeRecipes{}
		rec := recipeRequest(t, recipes, method, path, body)
		requireErrorCode(t, rec, http.StatusBadRequest, apigen.ErrorCodeInvalidRequest)
		if len(recipes.calls) != 0 {
			t.Errorf("calls = %q, want none", recipes.calls)
		}
	}
	meta, large, preview := uploadPart{"meta", uploadMeta}, uploadPart{"large", "LARGE"}, uploadPart{"preview", "PREVIEW"}

	for name, body := range map[string]string{
		"no multipart":              setCropBody,
		"empty":                     "",
		"no parts":                  multipartBody(),
		"no preview":                multipartBody(meta, large),
		"wrong order":               multipartBody(large, preview, meta),
		"files swapped":             multipartBody(meta, preview, large),
		"a fourth part":             multipartBody(meta, large, preview, uploadPart{"original", "x"}),
		"meta is no JSON":           multipartBody(uploadPart{"meta", "{"}, large, preview),
		"meta has something behind": multipartBody(uploadPart{"meta", uploadMeta + "x"}, large, preview),
		"cut off in a file":         uploadBody()[:len(uploadBody())/2],
		"cut off before the end":    strings.TrimSuffix(uploadBody(), "--"+uploadBoundary+"--\r\n"),
		"the whole body too large":  multipartBody(meta, uploadPart{"large", strings.Repeat("a", maxImageUploadBytes)}, preview),
	} {
		t.Run("upload: "+name, func(t *testing.T) {
			requireInvalid(t, http.MethodPut, recipeImagePathFor(), body)
		})
	}

	// Without one of the fields, or with the nil UUID.
	for _, field := range []string{`"baseSeq":9,`, `"focusX":0.25,`, `"focusY":0.75,`, `,"zoom":1.5`, fmt.Sprintf(`"id":%q,`, testImageID)} {
		t.Run("upload without "+field, func(t *testing.T) {
			body := multipartBody(uploadPart{"meta", strings.Replace(uploadMeta, field, "", 1)}, large, preview)
			requireInvalid(t, http.MethodPut, recipeImagePathFor(), body)
		})
		t.Run("crop without "+field, func(t *testing.T) {
			field = strings.Replace(field, `"id"`, `"imageId"`, 1)
			requireInvalid(t, http.MethodPut, recipeImageCropPathFor(), strings.Replace(setCropBody, field, "", 1))
		})
	}
	nilID := func(s string) string { return strings.Replace(s, testImageID.String(), uuid.Nil.String(), 1) }
	requireInvalid(t, http.MethodPut, recipeImagePathFor(), multipartBody(uploadPart{"meta", nilID(uploadMeta)}, large, preview))
	requireInvalid(t, http.MethodPut, recipeImageCropPathFor(), nilID(setCropBody))

	for _, query := range []string{"", "?baseSeq=", "?baseSeq=x", "?baseSeq=1.5", "?baseSeq=1&baseSeq=1"} {
		requireInvalid(t, http.MethodDelete, recipeImagePathFor()+query, "")
	}
	for _, size := range []string{"original", "Large"} {
		requireInvalid(t, http.MethodGet, recipeImageFilePathFor(size), "")
	}
	requireInvalid(t, http.MethodGet, recipePathFor()+"/images/x/large", "")
}

func TestPutRecipeImage_largestBody(t *testing.T) {
	recipes := &fakeRecipes{}
	file := strings.Repeat("a", recipe.MaxImageBytes)
	body := multipartBody(uploadPart{"meta", uploadMeta}, uploadPart{"large", file}, uploadPart{"preview", file})

	rec := recipeRequest(t, recipes, http.MethodPut, recipeImagePathFor(), body)

	if rec.Code != http.StatusOK || len(recipes.gotImage.Large) != len(file) || len(recipes.gotImage.Preview) != len(file) {
		t.Errorf("status = %d with %d and %d bytes, want 200 with twice %d",
			rec.Code, len(recipes.gotImage.Large), len(recipes.gotImage.Preview), len(file))
	}
}

func TestGetRecipeImage(t *testing.T) {
	get := func(recipes *fakeRecipes, etag string) *httptest.ResponseRecorder {
		router := NewRouter(recipeDeps(config.EnvDevelopment, recipes))
		req := httptest.NewRequest(http.MethodGet, recipeImageFilePathFor("preview"), nil)
		req.AddCookie(&http.Cookie{Name: sessionCookieName(config.EnvDevelopment), Value: groupToken})
		if etag != "" {
			req.Header.Set("If-None-Match", etag)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
	requireHeaders := func(t *testing.T, rec *httptest.ResponseRecorder, want map[string]string) {
		t.Helper()
		for name, value := range want {
			if got := rec.Header().Get(name); got != value {
				t.Errorf("%s = %q, want %q", name, got, value)
			}
		}
	}
	const etag = `"version-preview"`

	t.Run("the file", func(t *testing.T) {
		recipes := &fakeRecipes{imageFile: "JPEG"}
		rec := get(recipes, "")
		if rec.Code != http.StatusOK || rec.Body.String() != "JPEG" {
			t.Errorf("status = %d, body = %q", rec.Code, rec.Body)
		}
		want := fmt.Sprintf("Open %s %s %s preview", testUserID, testRecipeID, testImageID)
		if len(recipes.calls) != 1 || recipes.calls[0] != want {
			t.Errorf("calls = %q, want %q", recipes.calls, want)
		}
		requireHeaders(t, rec, map[string]string{
			"Content-Type": "image/jpeg", "Content-Length": "4", "ETag": etag,
			"Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff", "Last-Modified": "",
		})
	})

	t.Run("the browser has it: 304, but only after asking the service", func(t *testing.T) {
		recipes := &fakeRecipes{imageFile: "JPEG"}
		rec := get(recipes, etag)
		if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 || len(recipes.calls) != 1 {
			t.Errorf("status = %d, %d bytes, calls = %q; want 304, none, one", rec.Code, rec.Body.Len(), recipes.calls)
		}
		requireHeaders(t, rec, map[string]string{"ETag": etag, "Cache-Control": "private, no-cache"})
	})

	t.Run("the browser has an older one", func(t *testing.T) {
		if rec := get(&fakeRecipes{imageFile: "JPEG"}, `"version-old"`); rec.Code != http.StatusOK {
			t.Errorf("status = %d, want 200", rec.Code)
		}
	})

	t.Run("not found is not stored, whatever the browser has", func(t *testing.T) {
		rec := get(&fakeRecipes{err: recipe.ErrImageNotFound}, etag)
		requireErrorCode(t, rec, http.StatusNotFound, apigen.ErrorCodeRecipeImageNotFound)
		requireHeaders(t, rec, map[string]string{"Cache-Control": "no-store", "ETag": ""})
	})
}

// uploadServer serves only the upload, on a real connection and with a short
// timeout.
func uploadServer(t *testing.T, recipes RecipeImageService, timeout time.Duration) *httptest.Server {
	t.Helper()
	handler := putRecipeImageHandler(recipes, timeout)
	mux := http.NewServeMux()
	mux.HandleFunc("PUT "+recipeImagePath, func(w http.ResponseWriter, r *http.Request) {
		handler(w, r.WithContext(context.WithValue(r.Context(), userIDKey{}, testUserID)))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

// startUpload sends the header of an upload and the first part of its body.
func startUpload(t *testing.T, srv *httptest.Server, sent string, length int) net.Conn {
	t.Helper()
	conn, err := net.Dial("tcp", srv.Listener.Addr().String())
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	_, err = fmt.Fprintf(conn, "PUT %s HTTP/1.1\r\nHost: test\r\nContent-Type: %s\r\nContent-Length: %d\r\n\r\n%s",
		recipeImagePathFor(), contentTypeOf(uploadBody()), length, sent)
	if err != nil {
		t.Fatalf("send: %v", err)
	}
	return conn
}

func TestPutRecipeImage_tooSlow(t *testing.T) {
	recipes := &fakeRecipes{}
	srv := uploadServer(t, recipes, 100*time.Millisecond)
	body := uploadBody()

	conn := startUpload(t, srv, body[:len(body)/2], len(body))
	resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		t.Fatalf("read answer: %v", err)
	}
	defer func() { _ = resp.Body.Close() }()
	answer, _ := io.ReadAll(resp.Body)

	if resp.StatusCode != http.StatusRequestTimeout || !bytes.Contains(answer, []byte(apigen.ErrorCodeRequestTimeout)) {
		t.Errorf("status = %d, body = %s; want 408 %s", resp.StatusCode, answer, apigen.ErrorCodeRequestTimeout)
	}
	if len(recipes.calls) != 0 {
		t.Errorf("calls = %q, want none", recipes.calls)
	}
}

// slowImages takes longer than the timeout of the upload and then reports
// whether the request was cancelled.
type slowImages struct {
	fakeRecipes
	wait time.Duration
	// started is closed when Put begins, if it is set.
	started chan struct{}
}

func (s *slowImages) Put(ctx context.Context, _, _ uuid.UUID, _ recipe.NewImage) (recipe.ImageState, error) {
	if s.started != nil {
		close(s.started)
	}
	select {
	case <-ctx.Done():
		return recipe.ImageState{}, ctx.Err()
	case <-time.After(s.wait):
		return recipe.ImageState{}, nil
	}
}

// The timeout is for the body only: the work after it may take longer, and
// the connection stays usable for the next request.
func TestPutRecipeImage_timeoutEndsWithTheBody(t *testing.T) {
	const timeout = 100 * time.Millisecond
	srv := uploadServer(t, &slowImages{wait: 3 * timeout}, timeout)
	body := uploadBody()
	conn := startUpload(t, srv, body, len(body))
	answers := bufio.NewReader(conn)
	for i := range 2 {
		resp, err := http.ReadResponse(answers, nil)
		if err != nil {
			t.Fatalf("read answer %d: %v", i+1, err)
		}
		_, _ = io.Copy(io.Discard, resp.Body)
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Errorf("answer %d: status = %d, want 200", i+1, resp.StatusCode)
		}
		if i == 0 {
			time.Sleep(2 * timeout)
			if _, err := fmt.Fprintf(conn, "PUT %s HTTP/1.1\r\nHost: test\r\nContent-Type: %s\r\nContent-Length: %d\r\n\r\n%s",
				recipeImagePathFor(), contentTypeOf(body), len(body), body); err != nil {
				t.Fatalf("send again: %v", err)
			}
		}
	}
}

// A client that gives up while its image waits to be checked is no error of
// the server.
func TestPutRecipeImage_clientGone(t *testing.T) {
	var log bytes.Buffer
	before := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&log, nil)))
	defer slog.SetDefault(before)
	images := &slowImages{wait: 5 * time.Second, started: make(chan struct{})}
	srv := uploadServer(t, images, 5*time.Second)
	body := uploadBody()

	conn := startUpload(t, srv, body, len(body))
	<-images.started
	_ = conn.Close()
	// Close waits until the handler has returned.
	srv.Close()

	if got := log.String(); strings.Contains(got, "level=ERROR") || !strings.Contains(got, "the client is gone") {
		t.Errorf("log = %q, want no ERROR", got)
	}
}

// An upload that is aborted halfway never reaches the service, so nothing is
// written.
func TestPutRecipeImage_aborted(t *testing.T) {
	recipes := &fakeRecipes{}
	srv := uploadServer(t, recipes, 5*time.Second)
	body := uploadBody()

	conn := startUpload(t, srv, body[:len(body)-20], len(body))
	_ = conn.Close()
	// Close waits until the handler has returned.
	srv.Close()

	if len(recipes.calls) != 0 {
		t.Errorf("calls = %q, want none", recipes.calls)
	}
}
