package server

import (
	"context"
	"encoding/xml"
	"fmt"
	"hash/crc32"
	"io"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/html"

	"github.com/sartoopjj/thefeed/internal/protocol"
)

const (
	tumblrCacheTTL     = 10 * time.Minute
	tumblrRequestLimit = 8 * time.Second
	tumblrMaxBodyBytes = 4 << 20
)

var tumblrHostPattern = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$`)

// TumblrPublicReader fetches public Tumblr blogs over their RSS feeds, which
// need no account, API key or login, so posts (including mature-flagged blogs
// the operator explicitly lists) are readable without signing in to Tumblr.
type TumblrPublicReader struct {
	accounts      []string
	feed          *Feed
	msgLimit      int
	client        *http.Client
	cache         map[string]tumblrCacheEntry
	fetchInterval time.Duration

	mu      sync.RWMutex
	baseCh  int
	refresh chan struct{}

	fetchMu  sync.Mutex
	inflight map[string]bool
}

type tumblrCacheEntry struct {
	messages []protocol.Message
	title    string
	fetched  time.Time
}

type tumblrRSS struct {
	Channel struct {
		Title string          `xml:"title"`
		Items []tumblrRSSItem `xml:"item"`
	} `xml:"channel"`
}

type tumblrRSSItem struct {
	GUID        string `xml:"guid"`
	Link        string `xml:"link"`
	Title       string `xml:"title"`
	Description string `xml:"description"`
	Encoded     string `xml:"encoded"`
	PubDate     string `xml:"pubDate"`
	Media       []struct {
		URL string `xml:"url,attr"`
	} `xml:"content"`
}

// NewTumblrPublicReader creates a reader for the given blog names or custom
// domains ("staff" becomes staff.tumblr.com, "photos.example.com" is used as-is).
func NewTumblrPublicReader(accounts []string, feed *Feed, msgLimit, baseCh int) *TumblrPublicReader {
	return &TumblrPublicReader{
		accounts:      append([]string{}, accounts...),
		feed:          feed,
		msgLimit:      msgLimit,
		client:        &http.Client{Timeout: 30 * time.Second, CheckRedirect: xRSSCheckRedirect},
		cache:         make(map[string]tumblrCacheEntry),
		fetchInterval: tumblrCacheTTL,
		baseCh:        baseCh,
		refresh:       make(chan struct{}, 1),
		inflight:      make(map[string]bool),
	}
}

// SetFetchInterval overrides the background refresh interval.
func (tr *TumblrPublicReader) SetFetchInterval(d time.Duration) {
	if d > 0 {
		tr.fetchInterval = d
	}
}

// RequestRefresh asks the reader to fetch immediately.
func (tr *TumblrPublicReader) RequestRefresh() {
	select {
	case tr.refresh <- struct{}{}:
	default:
	}
}

// UpdateChannels is a no-op; Tumblr accounts are fixed by config.
func (tr *TumblrPublicReader) UpdateChannels(_ []string) {}

// SetBaseCh updates the first channel number used by Tumblr blogs.
func (tr *TumblrPublicReader) SetBaseCh(baseCh int) {
	tr.mu.Lock()
	tr.baseCh = baseCh
	tr.mu.Unlock()
}

// Run fetches all blogs once, then on an interval or on demand until ctx ends.
func (tr *TumblrPublicReader) Run(ctx context.Context) error {
	tr.fetchAll(ctx)
	ticker := time.NewTicker(tr.fetchInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
			tr.fetchAll(ctx)
		case <-tr.refresh:
			tr.fetchAll(ctx)
		}
	}
}

func (tr *TumblrPublicReader) fetchAll(ctx context.Context) {
	log.Printf("[tumblr] fetch cycle started for %d blogs", len(tr.accounts))
	start := time.Now()
	var fetched, failed, skipped int

	tr.mu.RLock()
	baseCh := tr.baseCh
	tr.mu.RUnlock()

	for i, account := range tr.accounts {
		if ctx.Err() != nil {
			return
		}
		ch := baseCh + i
		msgs, title, fresh, err := tr.load(ctx, account, ch)
		if err != nil {
			log.Printf("[tumblr] fetch %s: %v", account, err)
			failed++
			continue
		}
		if len(msgs) == 0 {
			skipped++
			continue
		}
		if title != "" {
			tr.feed.SetChannelDisplayName(ch, title)
		}
		tr.feed.SetChatInfo(ch, protocol.ChatTypeTumblr, false)
		tr.feed.UpdateChannel(ch, msgs)
		if fresh {
			fetched++
		} else {
			skipped++
		}
	}

	log.Printf("[tumblr] fetch cycle done in %s: %d fetched, %d failed, %d skipped, %d total",
		time.Since(start).Round(time.Millisecond), fetched, failed, skipped, len(tr.accounts))
}

func (tr *TumblrPublicReader) load(ctx context.Context, account string, ch int) ([]protocol.Message, string, bool, error) {
	host, err := tumblrBlogHost(account)
	if err != nil {
		return nil, "", false, err
	}

	tr.mu.RLock()
	entry, ok := tr.cache[account]
	tr.mu.RUnlock()
	if ok && time.Since(entry.fetched) < tr.fetchInterval {
		return entry.messages, entry.title, false, nil
	}

	tr.fetchMu.Lock()
	if tr.inflight[account] {
		tr.fetchMu.Unlock()
		if ok {
			return entry.messages, entry.title, false, nil
		}
		return nil, "", false, nil
	}
	tr.inflight[account] = true
	tr.fetchMu.Unlock()
	defer func() {
		tr.fetchMu.Lock()
		delete(tr.inflight, account)
		tr.fetchMu.Unlock()
	}()

	body, err := tumblrRSSGet(ctx, tr.client, "https://"+host+"/rss")
	if err != nil {
		return nil, "", false, err
	}
	msgs, sources, title, err := parseTumblrRSS(body, account)
	if err != nil {
		return nil, "", false, err
	}

	// Drop garbled items while keeping the media list index-aligned.
	cleaned := msgs[:0]
	cleanedSources := sources[:0]
	for i, m := range msgs {
		if !isReadableText(m.Text) {
			continue
		}
		src := mediaSource{}
		if i < len(sources) {
			src = sources[i]
		}
		cleaned = append(cleaned, m)
		cleanedSources = append(cleanedSources, src)
	}
	msgs, sources = cleaned, cleanedSources

	if cache := tr.feed.MediaCache(); cache != nil {
		applyHTTPMediaSources(ctx, cache, msgs, sources)
	}

	limit := tr.msgLimit
	if limit <= 0 {
		limit = 15
	}
	if len(msgs) > limit {
		msgs = msgs[:limit]
	}

	tr.mu.Lock()
	tr.cache[account] = tumblrCacheEntry{messages: msgs, title: title, fetched: time.Now()}
	tr.mu.Unlock()

	return msgs, title, true, nil
}

// tumblrBlogHost turns a configured account into the blog's host name.
func tumblrBlogHost(account string) (string, error) {
	name := strings.TrimSpace(strings.TrimPrefix(account, "@"))
	name = strings.TrimPrefix(name, "tumblr/")
	if name == "" {
		return "", fmt.Errorf("empty Tumblr blog name")
	}
	if strings.Contains(name, "://") {
		u, err := url.Parse(name)
		if err != nil || u.Host == "" {
			return "", fmt.Errorf("invalid Tumblr blog %q", account)
		}
		name = u.Host
	}
	name = strings.TrimSuffix(strings.TrimSuffix(name, "/rss"), "/")
	if !strings.Contains(name, ".") {
		name += ".tumblr.com"
	}
	if !tumblrHostPattern.MatchString(name) {
		return "", fmt.Errorf("invalid Tumblr blog %q", account)
	}
	return name, nil
}

func tumblrRSSGet(ctx context.Context, c *http.Client, u string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; thefeed/1.0; +https://github.com/sartoopjj/thefeed)")
	req.Header.Set("Accept", "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8")

	resp, err := c.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() {
		if err := resp.Body.Close(); err != nil {
			log.Printf("[tumblr] close response body: %v", err)
		}
	}()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s: unexpected HTTP status %s", u, resp.Status)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, tumblrMaxBodyBytes))
	if err != nil {
		return nil, err
	}
	return body, nil
}

func parseTumblrRSS(body []byte, account string) ([]protocol.Message, []mediaSource, string, error) {
	var rss tumblrRSS
	if err := xml.Unmarshal(body, &rss); err != nil {
		return nil, nil, "", fmt.Errorf("parse tumblr rss: %w", err)
	}
	title := strings.TrimSpace(rss.Channel.Title)
	if title == "" {
		title = account
	}

	var msgs []protocol.Message
	var sources []mediaSource
	seen := make(map[uint32]bool)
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

		if text == "" {
			text = strings.TrimSpace(item.Title)
		}
		if text == "" && len(images) == 0 {
			text = protocol.MediaFile + "\n" + strings.TrimSpace(item.Link)
		}
		if text == "" {
			text = protocol.MediaImage
		}

		msg := protocol.Message{
			ID:        id,
			Text:      string(sanitizeUTF8([]byte(text))),
			Timestamp: parseRSSDate(item.PubDate),
		}
		msgs = append(msgs, msg)

		src := mediaSource{}
		if len(images) > 0 {
			src = mediaSource{
				tag:       protocol.MediaImage,
				url:       images[0],
				extraURLs: images[1:],
			}
		}
		sources = append(sources, src)
	}
	return msgs, sources, title, nil
}

// extractTumblrContent pulls readable text and image URLs out of a Tumblr
// post's HTML body.
func extractTumblrContent(src string) (string, []string) {
	src = strings.TrimSpace(src)
	if src == "" {
		return "", nil
	}
	root, err := html.Parse(strings.NewReader(src))
	if err != nil {
		return strings.TrimSpace(html.UnescapeString(src)), nil
	}

	var b strings.Builder
	var images []string
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		switch n.Type {
		case html.TextNode:
			t := strings.TrimSpace(n.Data)
			if t != "" {
				if b.Len() > 0 {
					last := b.String()[b.Len()-1]
					if last != '\n' && last != ' ' {
						b.WriteByte(' ')
					}
				}
				b.WriteString(t)
			}
		case html.ElementNode:
			switch n.Data {
			case "img":
				for _, attr := range n.Attr {
					if attr.Key == "src" && strings.TrimSpace(attr.Val) != "" {
						images = append(images, strings.TrimSpace(attr.Val))
						break
					}
				}
			case "br", "p", "div", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "tr":
				if b.Len() > 0 {
					b.WriteByte('\n')
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
		if n.Type == html.ElementNode {
			switch n.Data {
			case "p", "div", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "tr":
				if b.Len() > 0 {
					b.WriteByte('\n')
				}
			}
		}
	}
	walk(root)

	text := b.String()
	for strings.Contains(text, "\n\n") {
		text = strings.ReplaceAll(text, "\n\n", "\n")
	}
	lines := strings.Split(text, "\n")
	for i, line := range lines {
		lines[i] = strings.TrimSpace(line)
	}
	return strings.TrimSpace(strings.Join(lines, "\n")), dedupeStrings(images)
}

func dedupeStrings(in []string) []string {
	seen := make(map[string]bool, len(in))
	out := make([]string, 0, len(in))
	for _, s := range in {
		s = strings.TrimSpace(s)
		if s == "" || seen[s] {
			continue
		}
		seen[s] = true
		out = append(out, s)
	}
	return out
}
