package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

const testXRSS = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>someone / @someone</title>
<item><title>someone</title><description><![CDATA[<p>A real looking tweet</p>]]></description>
<pubDate>Mon, 01 Dec 2025 10:00:00 GMT</pubDate><guid>https://x.com/someone/status/1234567890</guid>
<link>https://x.com/someone/status/1234567890</link></item>
</channel></rss>`

type stubTransport func(*http.Request) (*http.Response, error)

func (f stubTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func stubResponse(status int, body string) *http.Response {
	return &http.Response{
		StatusCode: status,
		Status:     fmt.Sprintf("%d %s", status, http.StatusText(status)),
		Header:     http.Header{"Content-Type": {"application/xml"}},
		Body:       io.NopCloser(strings.NewReader(body)),
	}
}

func TestFetchXUserUsesWhicheverMirrorAnswers(t *testing.T) {
	client := &http.Client{Transport: stubTransport(func(r *http.Request) (*http.Response, error) {
		if strings.Contains(r.URL.Hostname(), "dead") {
			return stubResponse(http.StatusInternalServerError, "boom"), nil
		}
		return stubResponse(http.StatusOK, testXRSS), nil
	})}

	posts, title, err := FetchXUser(context.Background(), client, "someone", "https://dead.example,https://alive.example")
	if err != nil {
		t.Fatalf("FetchXUser error: %v", err)
	}
	if len(posts) != 1 {
		t.Fatalf("posts = %d, want 1", len(posts))
	}
	if title != "someone / @someone" {
		t.Errorf("title = %q", title)
	}
	if posts[0].Text == "" || posts[0].ID == 0 {
		t.Errorf("post missing text or id: %+v", posts[0])
	}
}

func TestFetchXUserDoesNotWaitForAHangingMirror(t *testing.T) {
	client := &http.Client{Transport: stubTransport(func(r *http.Request) (*http.Response, error) {
		if strings.Contains(r.URL.Hostname(), "slow") {
			<-r.Context().Done()
			return nil, r.Context().Err()
		}
		return stubResponse(http.StatusOK, testXRSS), nil
	})}

	start := time.Now()
	posts, _, err := FetchXUser(context.Background(), client, "someone", "https://slow.example,https://alive.example")
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("FetchXUser error: %v", err)
	}
	if len(posts) != 1 {
		t.Fatalf("posts = %d, want 1", len(posts))
	}
	if elapsed > 2*time.Second {
		t.Fatalf("took %s; a hanging mirror must not hold the answer", elapsed)
	}
}

func TestFetchXUserRateLimitedWhenEveryMirrorIsThrottled(t *testing.T) {
	client := &http.Client{Transport: stubTransport(func(r *http.Request) (*http.Response, error) {
		return stubResponse(http.StatusTooManyRequests, ""), nil
	})}

	_, _, err := FetchXUser(context.Background(), client, "someone", "https://a.example,https://b.example")
	if !errors.Is(err, ErrPublicRateLimited) {
		t.Fatalf("err = %v, want ErrPublicRateLimited", err)
	}
}
