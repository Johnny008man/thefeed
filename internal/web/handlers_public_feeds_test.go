package web

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func feedClient(body string, status int) *http.Client {
	return &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: status,
			Status:     fmt.Sprintf("%d %s", status, http.StatusText(status)),
			Header:     http.Header{"Content-Type": {"application/xml"}},
			Body:       io.NopCloser(strings.NewReader(body)),
			Request:    r,
		}, nil
	})}
}

// tumblrReadFixture builds the legacy JSON feed the pager reads.
func tumblrReadFixture(pagePosts, total int) string {
	posts := make([]map[string]any, 0, pagePosts)
	for i := 0; i < pagePosts; i++ {
		posts = append(posts, map[string]any{
			"id":           fmt.Sprintf("8081880930668871%02d", i),
			"url":          fmt.Sprintf("https://staff.tumblr.com/post/%d", i),
			"date-gmt":     "2026-02-10 18:30:27 GMT",
			"regular-title": fmt.Sprintf("Post %d", i),
			"regular-body": fmt.Sprintf("<p>Hello <b>world</b> %d</p><img src=\"https://64.media.tumblr.com/%d.jpg\">", i, i),
		})
	}
	payload := map[string]any{
		"tumblelog":   map[string]any{"title": "Staff Blog"},
		"posts-total": total,
		"posts":       posts,
	}
	b, _ := json.Marshal(payload)
	return "var tumblr_api_read = " + string(b) + ";"
}

func tumblrRSSFixture(posts int) string {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Staff Blog</title>`)
	for i := 0; i < posts; i++ {
		fmt.Fprintf(&b, `<item><title>Post %d</title><link>https://staff.tumblr.com/post/%d</link>`+
			`<guid>https://staff.tumblr.com/post/%d</guid><pubDate>Mon, 01 Dec 2025 10:00:00 GMT</pubDate>`+
			`<description><![CDATA[<p>Hello %d</p>]]></description></item>`, i, i, i, i)
	}
	b.WriteString(`</channel></rss>`)
	return b.String()
}

func xFixture(posts int) string {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>someone / @someone</title>`)
	for i := 0; i < posts; i++ {
		fmt.Fprintf(&b, `<item><title>someone</title><description><![CDATA[<p>Tweet number %d</p>`+
			`<img src="https://pbs.twimg.com/media/%d.jpg">]]></description>`+
			`<pubDate>Mon, 01 Dec 2025 10:00:00 GMT</pubDate>`+
			`<guid>https://x.com/someone/status/123456789%d</guid>`+
			`<link>https://x.com/someone/status/123456789%d</link></item>`, i, i, i, i)
	}
	b.WriteString(`</channel></rss>`)
	return b.String()
}

func decodeBody(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var got map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("response is not JSON: %v (%s)", err, rec.Body.String())
	}
	return got
}

func TestTumblrBlogHandlerPagesThroughTheReadAPI(t *testing.T) {
	s := &Server{publicFeedClient: feedClient(tumblrReadFixture(20, 60), http.StatusOK)}

	rec := httptest.NewRecorder()
	s.handleTumblrBlog(rec, httptest.NewRequest(http.MethodGet, "/api/tumblr/blog?name=staff&start=0", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}
	got := decodeBody(t, rec)
	if got["title"] != "Staff Blog" {
		t.Errorf("title = %v", got["title"])
	}
	posts, _ := got["posts"].([]any)
	if len(posts) != 20 {
		t.Fatalf("posts = %d, want 20", len(posts))
	}
	first, _ := posts[0].(map[string]any)
	for _, key := range []string{"id", "text", "link", "timestamp", "images"} {
		if _, ok := first[key]; !ok {
			t.Errorf("first post missing %q: %v", key, first)
		}
	}
	images, _ := first["images"].([]any)
	if len(images) == 0 || !strings.HasPrefix(images[0].(string), "https://64.media.tumblr.com/") {
		t.Errorf("first post images = %v", first["images"])
	}
	if got["more"] != true {
		t.Errorf("more = %v, want true (60 total, 20 on the page)", got["more"])
	}
}

func TestTumblrBlogHandlerStopsAtTheLastPage(t *testing.T) {
	s := &Server{publicFeedClient: feedClient(tumblrReadFixture(20, 40), http.StatusOK)}

	rec := httptest.NewRecorder()
	s.handleTumblrBlog(rec, httptest.NewRequest(http.MethodGet, "/api/tumblr/blog?name=staff&start=20", nil))
	got := decodeBody(t, rec)
	if got["start"] != float64(20) {
		t.Errorf("start = %v, want 20", got["start"])
	}
	if got["more"] != false {
		t.Errorf("more = %v, want false (40 total, page ends at 40)", got["more"])
	}
}

func TestTumblrBlogHandlerFallsBackToRSS(t *testing.T) {
	s := &Server{publicFeedClient: feedClient(tumblrRSSFixture(12), http.StatusOK)}
	rec := httptest.NewRecorder()
	s.handleTumblrBlog(rec, httptest.NewRequest(http.MethodGet, "/api/tumblr/blog?name=staff&start=0", nil))
	got := decodeBody(t, rec)
	posts, _ := got["posts"].([]any)
	if len(posts) != 12 {
		t.Fatalf("posts = %d, want 12 from the RSS fallback", len(posts))
	}
	if got["more"] != false {
		t.Errorf("more = %v, want false for the RSS fallback", got["more"])
	}
}

func TestTumblrBlogHandlerRejectsMissingName(t *testing.T) {
	s := &Server{publicFeedClient: feedClient(tumblrReadFixture(1, 1), http.StatusOK)}
	rec := httptest.NewRecorder()
	s.handleTumblrBlog(rec, httptest.NewRequest(http.MethodGet, "/api/tumblr/blog", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
}

func TestXUserHandlerServesPostsWithMedia(t *testing.T) {
	s := &Server{publicFeedClient: feedClient(xFixture(3), http.StatusOK)}
	rec := httptest.NewRecorder()
	s.handleXUser(rec, httptest.NewRequest(http.MethodGet, "/api/x/user?name=someone", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}
	got := decodeBody(t, rec)
	if got["title"] != "someone / @someone" {
		t.Errorf("title = %v", got["title"])
	}
	posts, _ := got["posts"].([]any)
	if len(posts) != 3 {
		t.Fatalf("posts = %d, want 3", len(posts))
	}
	first, _ := posts[0].(map[string]any)
	if text, _ := first["text"].(string); !strings.Contains(text, "Tweet number 0") {
		t.Errorf("first post text = %q", first["text"])
	}
	images, _ := first["images"].([]any)
	if len(images) == 0 || !strings.HasPrefix(images[0].(string), "https://pbs.twimg.com/media/") {
		t.Errorf("first post images = %v", first["images"])
	}
	if next, ok := got["next"]; !ok || next != "" {
		t.Errorf("next = %v, want an empty string", next)
	}
}

func TestXUserHandlerReportsRateLimit(t *testing.T) {
	s := &Server{publicFeedClient: feedClient("", http.StatusTooManyRequests)}
	rec := httptest.NewRecorder()
	s.handleXUser(rec, httptest.NewRequest(http.MethodGet, "/api/x/user?name=someone", nil))
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("status = %d, want 429", rec.Code)
	}
	if got := decodeBody(t, rec); got["code"] != "rate_limited" {
		t.Errorf("code = %v, want rate_limited", got["code"])
	}
}

func TestBrowseImgProxiesAnImage(t *testing.T) {
	old := browseImgClient
	browseImgClient = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusOK,
			Status:     "200 OK",
			Header:     http.Header{"Content-Type": {"image/jpeg"}},
			Body:       io.NopCloser(strings.NewReader("jpegbytes")),
			Request:    r,
		}, nil
	})}
	defer func() { browseImgClient = old }()

	s := &Server{}
	rec := httptest.NewRecorder()
	s.handleBrowseImg(rec, httptest.NewRequest(http.MethodGet, "/api/browse/img?u="+q("https://64.media.tumblr.com/a.jpg"), nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Content-Type"); got != "image/jpeg" {
		t.Errorf("content type = %q", got)
	}
	if rec.Body.String() != "jpegbytes" {
		t.Errorf("body = %q", rec.Body.String())
	}
}

func TestBrowseImgRejectsNonImageAndBadScheme(t *testing.T) {
	s := &Server{}
	rec := httptest.NewRecorder()
	s.handleBrowseImg(rec, httptest.NewRequest(http.MethodGet, "/api/browse/img?u="+q("file:///etc/passwd"), nil))
	if rec.Code != http.StatusBadRequest {
		t.Errorf("file scheme status = %d, want 400", rec.Code)
	}

	old := browseImgClient
	browseImgClient = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusOK,
			Status:     "200 OK",
			Header:     http.Header{"Content-Type": {"text/html"}},
			Body:       io.NopCloser(strings.NewReader("<html>")),
			Request:    r,
		}, nil
	})}
	defer func() { browseImgClient = old }()

	rec = httptest.NewRecorder()
	s.handleBrowseImg(rec, httptest.NewRequest(http.MethodGet, "/api/browse/img?u="+q("https://example.com/x"), nil))
	if rec.Code != http.StatusUnsupportedMediaType {
		t.Errorf("non-image status = %d, want 415", rec.Code)
	}
}

func q(v string) string {
	return strings.ReplaceAll(v, ":", "%3A")
}
