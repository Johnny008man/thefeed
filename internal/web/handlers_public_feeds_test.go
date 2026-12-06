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

func tumblrFixture(posts int) string {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Staff Blog</title>`)
	for i := 0; i < posts; i++ {
		fmt.Fprintf(&b, `<item><title>Post %d</title><link>https://staff.tumblr.com/post/%d</link>`+
			`<guid>https://staff.tumblr.com/post/%d</guid><pubDate>Mon, 01 Dec 2025 10:00:00 GMT</pubDate>`+
			`<description><![CDATA[<p>Hello <b>world</b> %d</p><img src="https://64.media.tumblr.com/%d.jpg">]]></description></item>`,
			i, i, i, i, i)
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

func TestTumblrBlogHandlerServesPostsAndPaging(t *testing.T) {
	s := &Server{publicFeedClient: feedClient(tumblrFixture(12), http.StatusOK)}

	rec := httptest.NewRecorder()
	s.handleTumblrBlog(rec, httptest.NewRequest(http.MethodGet, "/api/tumblr/blog?name=staff&start=0", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}
	got := decodeBody(t, rec)
	if got["title"] != "Staff Blog" {
		t.Errorf("title = %v, want %q", got["title"], "Staff Blog")
	}
	posts, _ := got["posts"].([]any)
	if len(posts) != 12 {
		t.Fatalf("posts = %d, want 12", len(posts))
	}
	first, _ := posts[0].(map[string]any)
	for _, key := range []string{"id", "text", "link", "timestamp", "images"} {
		if _, ok := first[key]; !ok {
			t.Errorf("first post missing %q: %v", key, first)
		}
	}
	if text, _ := first["text"].(string); !strings.Contains(text, "Hello world 0") {
		t.Errorf("first post text = %q, want it to contain %q", text, "Hello world 0")
	}
	images, _ := first["images"].([]any)
	if len(images) == 0 || !strings.HasPrefix(images[0].(string), "https://64.media.tumblr.com/") {
		t.Errorf("first post images = %v, want a tumblr media URL", first["images"])
	}
	if got["more"] != true {
		t.Errorf("more = %v, want true with 12 posts and start 0", got["more"])
	}

	rec = httptest.NewRecorder()
	s.handleTumblrBlog(rec, httptest.NewRequest(http.MethodGet, "/api/tumblr/blog?name=staff&start=8", nil))
	got = decodeBody(t, rec)
	if got["start"] != float64(8) {
		t.Errorf("start = %v, want 8", got["start"])
	}
	if got["more"] != false {
		t.Errorf("more = %v, want false on the last page", got["more"])
	}
}

func TestTumblrBlogHandlerRejectsMissingName(t *testing.T) {
	s := &Server{publicFeedClient: feedClient(tumblrFixture(1), http.StatusOK)}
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
		t.Errorf("first post images = %v, want the pbs.twimg.com URL", first["images"])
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
