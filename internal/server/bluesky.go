package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// blueskyAPIBase is the public AppView. It answers app.bsky.feed.getAuthorFeed
// without an app password, so the Bluesky section reads public timelines the
// same way the Tumblr section reads blogs.
var blueskyAPIBase = "https://public.api.bsky.app"

// blueskyPageSize is the page the AppView is asked for; it caps at 100.
const blueskyPageSize = 20

// blueskyFeed is the part of app.bsky.feed.getAuthorFeed the section uses.
type blueskyFeed struct {
	Feed []struct {
		Post struct {
			URI    string `json:"uri"`
			Author struct {
				Handle      string `json:"handle"`
				DisplayName string `json:"displayName"`
			} `json:"author"`
			Record struct {
				Text      string `json:"text"`
				CreatedAt string `json:"createdAt"`
			} `json:"record"`
			Embed json.RawMessage `json:"embed"`
		} `json:"post"`
	} `json:"feed"`
	Cursor string `json:"cursor"`
}

// blueskyEmbed covers both the plain image embed and the record-with-media
// wrapper, which nests the images one level deeper.
type blueskyEmbed struct {
	Images []blueskyImage `json:"images"`
	Media  *struct {
		Images []blueskyImage `json:"images"`
	} `json:"media"`
	External *struct {
		URI   string `json:"uri"`
		Title string `json:"title"`
	} `json:"external"`
}

type blueskyImage struct {
	Fullsize string `json:"fullsize"`
	Thumb    string `json:"thumb"`
}

// FetchBlueskyUserPage returns one page of an account's author feed, newest
// first, plus the cursor for the next page and the account's display name.
func FetchBlueskyUserPage(ctx context.Context, client *http.Client, actor, cursor string, limit int) ([]PublicPost, string, string, error) {
	actor = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(actor), "@"))
	if actor == "" {
		return nil, "", "", fmt.Errorf("missing bluesky handle")
	}
	if client == nil {
		client = http.DefaultClient
	}
	if limit <= 0 || limit > 100 {
		limit = blueskyPageSize
	}

	q := url.Values{}
	q.Set("actor", actor)
	q.Set("limit", strconv.Itoa(limit))
	if cursor != "" {
		q.Set("cursor", cursor)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		blueskyAPIBase+"/xrpc/app.bsky.feed.getAuthorFeed?"+q.Encode(), nil)
	if err != nil {
		return nil, "", "", err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "thefeed/1.0 (+bluesky section)")

	resp, err := client.Do(req)
	if err != nil {
		return nil, "", "", fmt.Errorf("bluesky: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode != http.StatusOK {
		return nil, "", "", fmt.Errorf("bluesky: http %d", resp.StatusCode)
	}

	var feed blueskyFeed
	if err := json.Unmarshal(sanitizeUTF8(body), &feed); err != nil {
		return nil, "", "", fmt.Errorf("bluesky: parse: %w", err)
	}

	posts := make([]PublicPost, 0, len(feed.Feed))
	title := ""
	for _, item := range feed.Feed {
		p := item.Post
		if strings.TrimSpace(p.Author.DisplayName) != "" && title == "" {
			title = strings.TrimSpace(p.Author.DisplayName)
		}
		post := PublicPost{Text: strings.TrimSpace(p.Record.Text)}
		post.Timestamp = blueskyTime(p.Record.CreatedAt)
		post.Link = blueskyPostLink(p.Author.Handle, p.URI)
		post.ID = blueskyPostID(p.URI)
		var embed blueskyEmbed
		if len(p.Embed) > 0 {
			_ = json.Unmarshal(p.Embed, &embed)
		}
		images := embed.Images
		if embed.Media != nil && len(embed.Media.Images) > 0 {
			images = embed.Media.Images
		}
		for _, img := range images {
			src := img.Fullsize
			if src == "" {
				src = img.Thumb
			}
			if src != "" {
				post.Images = append(post.Images, src)
			}
		}
		if embed.External != nil && post.Text == "" {
			post.Text = strings.TrimSpace(embed.External.Title)
		}
		posts = append(posts, post)
	}
	if title == "" {
		title = "@" + actor
	}
	return posts, title, feed.Cursor, nil
}

// blueskyTime parses the ISO timestamp the feed carries into unix seconds.
func blueskyTime(v string) uint32 {
	v = strings.TrimSpace(v)
	if v == "" {
		return 0
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if ts, err := time.Parse(layout, v); err == nil {
			return uint32(ts.Unix())
		}
	}
	return 0
}

// blueskyPostLink turns at://did/app.bsky.feed.post/<rkey> into the web URL
// a reader can open in a browser.
func blueskyPostLink(handle, uri string) string {
	handle = strings.TrimSpace(handle)
	if handle == "" {
		return ""
	}
	rkey := uri
	if i := strings.LastIndex(uri, "/"); i >= 0 {
		rkey = uri[i+1:]
	}
	if rkey == "" {
		return "https://bsky.app/profile/" + handle
	}
	return "https://bsky.app/profile/" + handle + "/post/" + rkey
}

// blueskyPostID keeps a stable numeric id per post, taken from the record key.
func blueskyPostID(uri string) uint32 {
	rkey := uri
	if i := strings.LastIndex(uri, "/"); i >= 0 {
		rkey = uri[i+1:]
	}
	var id uint32
	for _, r := range rkey {
		id = id*31 + uint32(r)
	}
	if id == 0 {
		id = 1
	}
	return id
}
