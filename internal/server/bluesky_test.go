package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

const blueskyStubFeed = `{
  "cursor": "c2",
  "feed": [
    {
      "post": {
        "uri": "at://did:plc:abc/app.bsky.feed.post/3kabc",
        "author": {"handle": "alice.bsky.social", "displayName": "Alice"},
        "record": {"text": "hello from bluesky", "createdAt": "2026-12-06T10:00:00.000Z"},
        "embed": {"$type": "app.bsky.embed.images#view",
                  "images": [{"fullsize": "https://cdn.example/full.jpg", "thumb": "https://cdn.example/thumb.jpg"}]}
      }
    },
    {
      "post": {
        "uri": "at://did:plc:abc/app.bsky.feed.post/3kdef",
        "author": {"handle": "alice.bsky.social"},
        "record": {"text": "second", "createdAt": "2026-12-06T09:00:00.000Z"},
        "embed": {"$type": "app.bsky.embed.recordWithMedia#view",
                  "media": {"images": [{"fullsize": "https://cdn.example/two.jpg"}]}}
      }
    }
  ]
}`

func TestFetchBlueskyUserPage(t *testing.T) {
	var gotActor, gotCursor, gotLimit string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/xrpc/app.bsky.feed.getAuthorFeed" {
			t.Errorf("unexpected path %q", r.URL.Path)
		}
		gotActor = r.URL.Query().Get("actor")
		gotCursor = r.URL.Query().Get("cursor")
		gotLimit = r.URL.Query().Get("limit")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(blueskyStubFeed))
	}))
	defer srv.Close()

	old := blueskyAPIBase
	blueskyAPIBase = srv.URL
	defer func() { blueskyAPIBase = old }()

	posts, title, next, err := FetchBlueskyUserPage(context.Background(), srv.Client(), "@alice.bsky.social", "c1", 0)
	if err != nil {
		t.Fatalf("fetch: %v", err)
	}
	if gotActor != "alice.bsky.social" {
		t.Errorf("actor = %q, want the @ stripped", gotActor)
	}
	if gotCursor != "c1" {
		t.Errorf("cursor = %q, want c1", gotCursor)
	}
	if gotLimit != "20" {
		t.Errorf("limit = %q, want the default 20", gotLimit)
	}
	if title != "Alice" {
		t.Errorf("title = %q, want Alice", title)
	}
	if next != "c2" {
		t.Errorf("next = %q, want c2", next)
	}
	if len(posts) != 2 {
		t.Fatalf("posts = %d, want 2", len(posts))
	}
	if posts[0].Text != "hello from bluesky" {
		t.Errorf("text = %q", posts[0].Text)
	}
	if posts[0].Link != "https://bsky.app/profile/alice.bsky.social/post/3kabc" {
		t.Errorf("link = %q", posts[0].Link)
	}
	if len(posts[0].Images) != 1 || posts[0].Images[0] != "https://cdn.example/full.jpg" {
		t.Errorf("images = %v", posts[0].Images)
	}
	// recordWithMedia nests the images one level deeper.
	if len(posts[1].Images) != 1 || posts[1].Images[0] != "https://cdn.example/two.jpg" {
		t.Errorf("nested images = %v", posts[1].Images)
	}
	if posts[0].Timestamp == 0 {
		t.Error("timestamp not parsed")
	}
	if posts[0].ID == posts[1].ID || posts[0].ID == 0 {
		t.Error("post ids should be distinct and non-zero")
	}
}
