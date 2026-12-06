package web

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

// The Tumblr section draws a full column of pictures, so a thumbnail must not
// pull the full-size original and a second look at the same picture must not
// touch the network at all. These two tests are the budget for that.

var testImgMu sync.Mutex
var testImg = map[int][]byte{}

func testJPEG(width int) []byte {
	testImgMu.Lock()
	defer testImgMu.Unlock()
	if b, ok := testImg[width]; ok {
		return b
	}
	height := width * 3 / 2
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			img.Set(x, y, color.RGBA{uint8(x%256), uint8(y%256), uint8((x + y) % 256), 255})
		}
	}
	var buf bytes.Buffer
	_ = jpeg.Encode(&buf, img, &jpeg.Options{Quality: 82})
	testImg[width] = buf.Bytes()
	return buf.Bytes()
}

// sizedCDN answers with the width the URL asks for, the way Tumblr's CDN does.
func sizedCDN(hits *int32) *http.Client {
	return &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		atomic.AddInt32(hits, 1)
		width := 1280
		for _, seg := range strings.Split(r.URL.Path, "/") {
			if m := tumblrPathSize.FindStringSubmatch(seg); m != nil {
				width, _ = strconv.Atoi(m[1])
			}
		}
		if m := tumblrLegacySize.FindStringSubmatch(r.URL.Path); m != nil && m[1] != "75sq" {
			width, _ = strconv.Atoi(m[1])
		}
		body := testJPEG(width)
		return &http.Response{
			StatusCode: http.StatusOK,
			Status:     "200 OK",
			Header:     http.Header{"Content-Type": {"image/jpeg"}},
			Body:       io.NopCloser(bytes.NewReader(body)),
			Request:    r,
		}, nil
	})}
}

func resetImgCache() {
	browseImgCache.Lock()
	browseImgCache.items = map[string]*browseImgEntry{}
	browseImgCache.bytes = 0
	browseImgCache.Unlock()
}

func TestBrowseImgServesTheSmallerVariant(t *testing.T) {
	var hits int32
	old := browseImgClient
	browseImgClient = sizedCDN(&hits)
	defer func() { browseImgClient = old }()
	resetImgCache()

	s := &Server{}
	photo := "https://64.media.tumblr.com/abcdef/0401186cfa311dc5-8b/s1280x1920/9a8b7c6d.png"
	full := getBrowseImg(t, s, photo, 0)
	thumb := getBrowseImg(t, s, photo, 640)

	if full.Code != http.StatusOK || thumb.Code != http.StatusOK {
		t.Fatalf("status full=%d thumb=%d", full.Code, thumb.Code)
	}
	if thumb.Body.Len()*2 > full.Body.Len() {
		t.Errorf("640px variant = %d bytes, want at most half of the %d byte original",
			thumb.Body.Len(), full.Body.Len())
	}
	// The browser should be able to keep the picture for good.
	if got := thumb.Header().Get("Cache-Control"); got != "public, max-age=31536000, immutable" {
		t.Errorf("Cache-Control = %q", got)
	}
}

func TestBrowseImgCachesAndRevalidates(t *testing.T) {
	var hits int32
	old := browseImgClient
	browseImgClient = sizedCDN(&hits)
	defer func() { browseImgClient = old }()
	resetImgCache()

	s := &Server{}
	photo := "https://64.media.tumblr.com/tumblr_abc_1280.jpg"

	first := getBrowseImg(t, s, photo, 500)
	if first.Code != http.StatusOK {
		t.Fatalf("first status = %d", first.Code)
	}
	if got := atomic.LoadInt32(&hits); got != 1 {
		t.Fatalf("origin calls after first load = %d, want 1", got)
	}

	second := getBrowseImg(t, s, photo, 500)
	if second.Body.Len() != first.Body.Len() {
		t.Errorf("cached body = %d bytes, want %d", second.Body.Len(), first.Body.Len())
	}
	if got := atomic.LoadInt32(&hits); got != 1 {
		t.Errorf("origin calls after a repeat load = %d, want 1 (served from memory)", got)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/browse/img?u=x", nil)
	req.Header.Set("If-None-Match", first.Header().Get("ETag"))
	rec := httptest.NewRecorder()
	req.URL, _ = url.Parse("/api/browse/img?u=" + url.QueryEscape(photo) + "&w=500")
	s.handleBrowseImg(rec, req)
	if rec.Code != http.StatusNotModified {
		t.Errorf("revalidate status = %d, want 304", rec.Code)
	}
	if rec.Body.Len() != 0 {
		t.Errorf("revalidate body = %d bytes, want 0", rec.Body.Len())
	}
	if got := atomic.LoadInt32(&hits); got != 1 {
		t.Errorf("origin calls after revalidate = %d, want 1", got)
	}
}

func TestTumblrSizedURL(t *testing.T) {
	cases := []struct {
		in   string
		want int
		out  string
	}{
		{"https://64.media.tumblr.com/a/b/s1280x1920/c.png", 640, "https://64.media.tumblr.com/a/b/s640x960/c.png"},
		{"https://64.media.tumblr.com/a/b/s640x960/c.png", 640, "https://64.media.tumblr.com/a/b/s640x960/c.png"},
		{"https://64.media.tumblr.com/a/b/s1280x1920/c.png", 0, "https://64.media.tumblr.com/a/b/s1280x1920/c.png"},
		{"https://64.media.tumblr.com/a/b/s500x750/c.png", 1280, "https://64.media.tumblr.com/a/b/s500x750/c.png"},
		{"https://64.media.tumblr.com/tumblr_abc_1280.jpg", 500, "https://64.media.tumblr.com/tumblr_abc_500.jpg"},
		{"https://64.media.tumblr.com/tumblr_abc_500.jpg", 1280, "https://64.media.tumblr.com/tumblr_abc_500.jpg"},
		{"https://example.com/s1280x1920/c.png", 640, "https://example.com/s1280x1920/c.png"},
	}
	for _, c := range cases {
		if got := tumblrSizedURL(c.in, c.want); got != c.out {
			t.Errorf("tumblrSizedURL(%q, %d) = %q, want %q", c.in, c.want, got, c.out)
		}
	}
}

func getBrowseImg(t *testing.T, s *Server, photo string, width int) *httptest.ResponseRecorder {
	t.Helper()
	target := fmt.Sprintf("/api/browse/img?u=%s&w=%d", url.QueryEscape(photo), width)
	rec := httptest.NewRecorder()
	s.handleBrowseImg(rec, httptest.NewRequest(http.MethodGet, target, nil))
	return rec
}
