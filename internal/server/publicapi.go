package server

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/sartoopjj/thefeed/internal/protocol"
)

// PublicPost is the JSON shape the app's X and Tumblr sections read from
// /api/x/user and /api/tumblr/blog.
type PublicPost struct {
	ID        uint32   `json:"id"`
	Title     string   `json:"title,omitempty"`
	Text      string   `json:"text,omitempty"`
	Timestamp uint32   `json:"timestamp,omitempty"`
	Images    []string `json:"images,omitempty"`
	Video     string   `json:"video,omitempty"`
	Link      string   `json:"link,omitempty"`
}

// ErrPublicRateLimited reports that every X mirror answered with HTTP 429.
var ErrPublicRateLimited = errors.New("rate limited")

var (
	publicTumblrClient = &http.Client{Timeout: 25 * time.Second}
	publicXClient      = &http.Client{Timeout: 25 * time.Second, CheckRedirect: xRSSCheckRedirect}
)

// FetchTumblrBlog reads a blog's public RSS feed and returns its posts newest
// first, together with the blog's display title. A nil client uses the default.
func FetchTumblrBlog(ctx context.Context, client *http.Client, account string) ([]PublicPost, string, error) {
	if client == nil {
		client = publicTumblrClient
	}
	host, err := tumblrBlogHost(account)
	if err != nil {
		return nil, "", err
	}
	body, err := tumblrRSSGet(ctx, client, "https://"+host+"/rss")
	if err != nil {
		return nil, "", err
	}
	var rss tumblrRSS
	if err := xml.Unmarshal(sanitizeUTF8(body), &rss); err != nil {
		return nil, "", fmt.Errorf("parse tumblr rss: %w", err)
	}
	title := strings.TrimSpace(rss.Channel.Title)
	if title == "" {
		title = account
	}

	posts := make([]PublicPost, 0, len(rss.Channel.Items))
	seen := make(map[uint32]bool, len(rss.Channel.Items))
	for _, item := range rss.Channel.Items {
		material := strings.TrimSpace(item.GUID)
		if material == "" {
			material = strings.TrimSpace(item.Link)
		}
		if material == "" {
			continue
		}
		id := crc32.ChecksumIEEE([]byte(material))
		if id == 0 {
			id = 1
		}
		if seen[id] {
			continue
		}
		seen[id] = true

		raw := item.Description
		if strings.TrimSpace(raw) == "" {
			raw = item.Encoded
		}
		text, images := extractTumblrContent(raw)
		for _, media := range item.Media {
			if u := strings.TrimSpace(media.URL); u != "" {
				images = append(images, u)
			}
		}
		images = dedupeStrings(images)
		if strings.TrimSpace(text) == "" {
			text = strings.TrimSpace(item.Title)
		}

		posts = append(posts, PublicPost{
			ID:        id,
			Title:     string(sanitizeUTF8([]byte(strings.TrimSpace(item.Title)))),
			Text:      string(sanitizeUTF8([]byte(strings.TrimSpace(text)))),
			Timestamp: parseRSSDate(item.PubDate),
			Images:    images,
			Link:      strings.TrimSpace(item.Link),
		})
	}
	return posts, title, nil
}

// FetchXUser reads a public X timeline through the RSS mirrors and returns its
// posts newest first, together with the account's display title. A nil client
// uses the default.
func FetchXUser(ctx context.Context, client *http.Client, username, instancesCSV string) ([]PublicPost, string, error) {
	if client == nil {
		client = publicXClient
	}
	username = strings.TrimSpace(username)
	username = strings.TrimPrefix(username, "@")
	username = strings.TrimPrefix(username, "x/")
	if username == "" {
		return nil, "", fmt.Errorf("missing username")
	}

	instances := normalizeXRSSInstances(instancesCSV)
	type xResult struct {
		posts []PublicPost
		title string
		err   error
	}
	results := make(chan xResult, len(instances))
	for _, instance := range instances {
		go func(instance string) {
			posts, title, err := fetchXFromMirror(ctx, client, instance, username)
			results <- xResult{posts: posts, title: title, err: err}
		}(instance)
	}

	var lastErr error
	rateLimited := false
	for range instances {
		res := <-results
		if res.err == nil {
			return res.posts, res.title, nil
		}
		if errors.Is(res.err, ErrPublicRateLimited) {
			rateLimited = true
		}
		lastErr = res.err
	}
	if rateLimited {
		return nil, "", ErrPublicRateLimited
	}
	if lastErr == nil {
		lastErr = fmt.Errorf("no X mirrors configured")
	}
	return nil, "", lastErr
}

// xMirrorTimeout bounds one mirror attempt so a dead host cannot hold the X
// section open; mirrors are raced, so a working one answers immediately.
const xMirrorTimeout = 10 * time.Second

func fetchXFromMirror(ctx context.Context, client *http.Client, instance, username string) ([]PublicPost, string, error) {
	ctx, cancel := context.WithTimeout(ctx, xMirrorTimeout)
	defer cancel()

	u := strings.TrimSuffix(instance, "/") + "/" + url.PathEscape(username) + "/rss"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; thefeed/1.0)")
	req.Header.Set("Accept", "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8")

	resp, err := client.Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("%s: %w", instance, err)
	}
	body, readErr := io.ReadAll(io.LimitReader(resp.Body, maxXRSSBodyBytes))
	if cerr := resp.Body.Close(); cerr != nil {
		return nil, "", fmt.Errorf("%s: close body: %w", instance, cerr)
	}
	if readErr != nil {
		return nil, "", fmt.Errorf("%s: %w", instance, readErr)
	}
	if resp.StatusCode == http.StatusTooManyRequests {
		return nil, "", ErrPublicRateLimited
	}
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("%s: unexpected HTTP status %s", instance, resp.Status)
	}

	msgs, sources, title, err := parseXRSSMessagesWithMedia(body, username)
	if err != nil {
		return nil, "", fmt.Errorf("%s: %w", instance, err)
	}
	posts := make([]PublicPost, 0, len(msgs))
	for i, m := range msgs {
		if !isReadableText(m.Text) {
			continue
		}
		post := PublicPost{ID: m.ID, Text: m.Text, Timestamp: m.Timestamp}
		if i < len(sources) {
			src := sources[i]
			if src.tag == protocol.MediaVideo {
				post.Video = src.url
			} else if src.url != "" {
				post.Images = append([]string{src.url}, src.extraURLs...)
			}
		}
		posts = append(posts, post)
	}
	if len(posts) == 0 {
		return nil, "", fmt.Errorf("%s: no readable posts", instance)
	}
	if strings.TrimSpace(title) == "" {
		title = "@" + username
	}
	return posts, title, nil
}
