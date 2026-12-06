package web

import (
	"bytes"
	"context"
	"fmt"
	"hash/fnv"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// maxBrowseImgBytes caps one proxied image; Tumblr's 1280px JPEGs sit well
// under it.
const maxBrowseImgBytes = 15 << 20

// The feed shows dozens of pictures per page and the WebView asks for them
// again on every scroll back, so the proxy keeps recent images in memory
// instead of re-downloading them. The budget is small enough for a phone.
const (
	browseImgCacheBudget     = 48 << 20
	browseImgCacheMaxEntries = 600
)

// browseImgClient dials only public addresses: the app runs on the user's phone
// and must not be turned into a probe for its own network.
var browseImgClient = &http.Client{
	Timeout: 25 * time.Second,
	Transport: &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout: 10 * time.Second,
			Control: func(network, address string, _ syscall.RawConn) error {
				host, _, err := net.SplitHostPort(address)
				if err != nil {
					return err
				}
				ip := net.ParseIP(host)
				if ip == nil {
					return nil
				}
				if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
					return fmt.Errorf("refusing private address %s", host)
				}
				return nil
			},
		}).DialContext,
		// A gallery page opens a burst of images at once; with the default
		// two idle connections per host the rest waited for a fresh TLS
		// handshake before the CDN answered anything.
		MaxIdleConns:        64,
		MaxIdleConnsPerHost: 32,
		IdleConnTimeout:     60 * time.Second,
		TLSHandshakeTimeout: 10 * time.Second,
		ForceAttemptHTTP2:   true,
		DisableCompression:  true, // images are already compressed
	},
}

type browseImgEntry struct {
	body        []byte
	contentType string
	etag        string
	used        int64
}

var browseImgCache = struct {
	sync.Mutex
	items map[string]*browseImgEntry
	bytes int64
}{items: make(map[string]*browseImgEntry)}

func browseImgCacheGet(key string) *browseImgEntry {
	browseImgCache.Lock()
	defer browseImgCache.Unlock()
	e := browseImgCache.items[key]
	if e != nil {
		e.used = time.Now().UnixNano()
	}
	return e
}

func browseImgCachePut(key string, e *browseImgEntry) {
	size := int64(len(e.body))
	if size > browseImgCacheBudget/4 {
		return // one giant image would evict the whole feed
	}
	e.used = time.Now().UnixNano()
	browseImgCache.Lock()
	defer browseImgCache.Unlock()
	if old := browseImgCache.items[key]; old != nil {
		browseImgCache.bytes -= int64(len(old.body))
	}
	browseImgCache.items[key] = e
	browseImgCache.bytes += size
	if browseImgCache.bytes <= browseImgCacheBudget && len(browseImgCache.items) <= browseImgCacheMaxEntries {
		return
	}
	// Drop the least recently used until the cache is comfortably inside the
	// budget again; this runs once per insert, over at most a few hundred keys.
	target := int64(browseImgCacheBudget) * 9 / 10
	for (browseImgCache.bytes > target || len(browseImgCache.items) > browseImgCacheMaxEntries) && len(browseImgCache.items) > 1 {
		var oldestKey string
		oldest := int64(1<<63 - 1)
		for k, v := range browseImgCache.items {
			if v.used < oldest && k != key {
				oldest, oldestKey = v.used, k
			}
		}
		if oldestKey == "" {
			break
		}
		browseImgCache.bytes -= int64(len(browseImgCache.items[oldestKey].body))
		delete(browseImgCache.items, oldestKey)
	}
}

// handleBrowseImg serves /api/browse/img?u=<image url>&w=<css width>. The
// Tumblr and X sections route every picture through it, so images load even
// where the phone's own connection blocks the CDN. `w` asks for a CDN variant
// near that width instead of the full-size original; the original is fetched
// when the CDN has no such variant.
func (s *Server) handleBrowseImg(w http.ResponseWriter, r *http.Request) {
	raw := strings.TrimSpace(r.URL.Query().Get("u"))
	if raw == "" {
		http.Error(w, "missing image url", http.StatusBadRequest)
		return
	}
	target, err := url.Parse(raw)
	if err != nil || (target.Scheme != "http" && target.Scheme != "https") || target.Host == "" {
		http.Error(w, "invalid image url", http.StatusBadRequest)
		return
	}
	want, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("w")))
	fetchURL := tumblrSizedURL(target.String(), want)

	entry, status := browseImgLoad(r.Context(), fetchURL)
	if status != http.StatusOK && fetchURL != target.String() {
		// No variant at that width: fall back to the original the post gave.
		fetchURL = target.String()
		entry, status = browseImgLoad(r.Context(), fetchURL)
	}
	if status != http.StatusOK {
		http.Error(w, "image fetch failed", status)
		return
	}

	h := w.Header()
	h.Set("Content-Type", entry.contentType)
	h.Set("Cache-Control", browseImgCacheControl(fetchURL))
	h.Set("ETag", entry.etag)
	h.Set("X-Content-Type-Options", "nosniff")
	if match := r.Header.Get("If-None-Match"); match != "" && strings.Contains(match, entry.etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Length", strconv.Itoa(len(entry.body)))
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(entry.body)
	}
}

// browseImgLoad returns the cached image or fetches and caches it. The status
// is http.StatusOK on success.
func browseImgLoad(ctx context.Context, src string) (*browseImgEntry, int) {
	if e := browseImgCacheGet(src); e != nil {
		return e, http.StatusOK
	}
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, src, nil)
	if err != nil {
		return nil, http.StatusBadGateway
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; thefeed/1.0)")
	req.Header.Set("Accept", "image/*,*/*;q=0.8")

	resp, err := browseImgClient.Do(req)
	if err != nil {
		return nil, http.StatusBadGateway
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, http.StatusBadGateway
	}
	contentType := strings.TrimSpace(resp.Header.Get("Content-Type"))
	if !strings.HasPrefix(strings.ToLower(contentType), "image/") {
		return nil, http.StatusUnsupportedMediaType
	}
	var buf bytes.Buffer
	if _, err := buf.ReadFrom(io.LimitReader(resp.Body, maxBrowseImgBytes)); err != nil {
		return nil, http.StatusBadGateway
	}
	e := &browseImgEntry{body: buf.Bytes(), contentType: contentType, etag: browseImgETag(src, buf.Len())}
	browseImgCachePut(src, e)
	return e, http.StatusOK
}

func browseImgETag(src string, size int) string {
	h := fnv.New64a()
	_, _ = h.Write([]byte(src))
	return `"` + strconv.FormatUint(h.Sum64(), 36) + "-" + strconv.Itoa(size) + `"`
}

// browseImgCacheControl: Tumblr's media paths carry the photo's own hash, so a
// given URL never changes content and the WebView can keep it for good.
func browseImgCacheControl(src string) string {
	u, err := url.Parse(src)
	if err == nil && strings.HasSuffix(strings.ToLower(u.Host), "tumblr.com") {
		return "public, max-age=31536000, immutable"
	}
	return "public, max-age=86400"
}

var (
	tumblrLegacySize = regexp.MustCompile(`_(75sq|100|250|400|500|540|640|1280|2048)(\.[A-Za-z0-9]+)$`)
	tumblrPathSize   = regexp.MustCompile(`^s(\d+)x(\d+)(_c\d+)?$`)
)

// tumblrSizeWidths are the widths Tumblr's CDN renders for a photo. Asking for
// the smallest one at or above the requested width keeps a thumbnail from
// pulling a 1280px JPEG.
var tumblrSizeWidths = []int{100, 250, 400, 500, 640, 1280, 2048}

// tumblrSizedURL rewrites a Tumblr media URL to the CDN variant that covers
// want pixels of width. Any other host, or want <= 0, comes back unchanged.
func tumblrSizedURL(raw string, want int) string {
	if want <= 0 {
		return raw
	}
	u, err := url.Parse(raw)
	if err != nil || !strings.HasSuffix(strings.ToLower(u.Host), ".tumblr.com") {
		return raw
	}
	bucket := 0
	for _, size := range tumblrSizeWidths {
		if size >= want {
			bucket = size
			break
		}
	}
	if bucket == 0 {
		return raw
	}
	if m := tumblrLegacySize.FindStringSubmatch(u.Path); m != nil {
		cur, _ := strconv.Atoi(m[1])
		if m[1] == "75sq" {
			cur = 75
		}
		if cur > 0 && cur <= bucket {
			return raw // already at or below the requested width
		}
		u.Path = strings.TrimSuffix(u.Path, m[0]) + "_" + strconv.Itoa(bucket) + m[2]
		return u.String()
	}
	segments := strings.Split(u.Path, "/")
	for i, seg := range segments {
		m := tumblrPathSize.FindStringSubmatch(seg)
		if m == nil || m[3] != "" {
			continue // crop variants (avatars) keep their own size
		}
		curW, _ := strconv.Atoi(m[1])
		curH, _ := strconv.Atoi(m[2])
		if curW == 0 || curH == 0 || curW <= bucket {
			return raw
		}
		newH := (curH*bucket + curW - 1) / curW
		segments[i] = "s" + strconv.Itoa(bucket) + "x" + strconv.Itoa(newH)
		u.Path = strings.Join(segments, "/")
		return u.String()
	}
	return raw
}
