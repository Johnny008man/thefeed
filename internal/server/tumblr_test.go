package server

import (
	"strings"
	"testing"

	"github.com/sartoopjj/thefeed/internal/protocol"
)

func TestTumblrBlogHost(t *testing.T) {
	cases := []struct {
		in, want string
		wantErr  bool
	}{
		{"staff", "staff.tumblr.com", false},
		{"@staff", "staff.tumblr.com", false},
		{"tumblr/staff", "staff.tumblr.com", false},
		{"staff.tumblr.com", "staff.tumblr.com", false},
		{"https://staff.tumblr.com/rss", "staff.tumblr.com", false},
		{"photos.example.com", "photos.example.com", false},
		{"", "", true},
		{"bad host!", "", true},
	}
	for _, c := range cases {
		got, err := tumblrBlogHost(c.in)
		if c.wantErr {
			if err == nil {
				t.Errorf("tumblrBlogHost(%q) = %q, want error", c.in, got)
			}
			continue
		}
		if err != nil {
			t.Errorf("tumblrBlogHost(%q) error: %v", c.in, err)
			continue
		}
		if got != c.want {
			t.Errorf("tumblrBlogHost(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

const tumblrTestRSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>Example Blog</title>
    <item>
      <title>Mature post</title>
      <link>https://example.tumblr.com/post/1</link>
      <guid>https://example.tumblr.com/post/1</guid>
      <description>&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;p&gt;&lt;img src="https://64.media.tumblr.com/a.jpg" /&gt;&lt;img src="https://64.media.tumblr.com/b.jpg" /&gt;&lt;/p&gt;</description>
      <pubDate>Mon, 24 Nov 2026 10:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Text only</title>
      <link>https://example.tumblr.com/post/2</link>
      <guid>https://example.tumblr.com/post/2</guid>
      <description>&lt;p&gt;Just words.&lt;/p&gt;</description>
      <pubDate>Tue, 25 Nov 2026 11:00:00 GMT</pubDate>
      <media:content url="https://64.media.tumblr.com/c.jpg" />
    </item>
    <item>
      <title>no id</title>
      <description>skip me</description>
    </item>
  </channel>
</rss>`

func TestParseTumblrRSS(t *testing.T) {
	msgs, sources, title, err := parseTumblrRSS([]byte(tumblrTestRSS), "example")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if title != "Example Blog" {
		t.Errorf("title = %q, want Example Blog", title)
	}
	if len(msgs) != 2 {
		t.Fatalf("got %d messages, want 2", len(msgs))
	}
	if len(sources) != len(msgs) {
		t.Fatalf("got %d sources for %d messages; media must be index-aligned", len(sources), len(msgs))
	}
	if !strings.Contains(msgs[0].Text, "Hello & welcome") {
		t.Errorf("text = %q, want decoded caption", msgs[0].Text)
	}
	if msgs[0].ID == 0 || msgs[1].ID == 0 {
		t.Error("message IDs must be non-zero")
	}
	if sources[0].tag != protocol.MediaImage || sources[0].url != "https://64.media.tumblr.com/a.jpg" {
		t.Errorf("first source = %+v, want image a.jpg", sources[0])
	}
	if len(sources[0].extraURLs) != 1 || sources[0].extraURLs[0] != "https://64.media.tumblr.com/b.jpg" {
		t.Errorf("extra URLs = %v, want b.jpg", sources[0].extraURLs)
	}
	if sources[1].tag != protocol.MediaImage || sources[1].url != "https://64.media.tumblr.com/c.jpg" {
		t.Errorf("media:content source = %+v, want c.jpg", sources[1])
	}
}

func TestExtractTumblrContent(t *testing.T) {
	text, images := extractTumblrContent(`<p>line one</p><p>line two<br/>line three</p><img src="x.jpg"><img src="x.jpg">`)
	if text != "line one\nline two\nline three" {
		t.Errorf("text = %q", text)
	}
	if len(images) != 1 || images[0] != "x.jpg" {
		t.Errorf("images = %v, want deduped x.jpg", images)
	}
}
