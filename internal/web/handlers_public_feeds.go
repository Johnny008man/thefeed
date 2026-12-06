package web

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/sartoopjj/thefeed/internal/server"
)

// publicFeedFirstPage is how many posts the Tumblr and X sections render at a
// time; the client paginates by index, so "more" only reports whether another
// page exists past start+publicFeedFirstPage.
const publicFeedFirstPage = 8

// handleTumblrBlog serves /api/tumblr/blog?name=<blog>&start=<n> for the
// Tumblr section: a blog's public RSS posts plus the cursor the client sent
// back so it can keep appending.
func (s *Server) handleTumblrBlog(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(r.URL.Query().Get("name"))
	if name == "" {
		writeJSONStatus(w, http.StatusBadRequest, map[string]any{"error": "missing blog name"})
		return
	}
	start, _ := strconv.Atoi(r.URL.Query().Get("start"))
	if start < 0 {
		start = 0
	}

	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	posts, title, err := server.FetchTumblrBlog(ctx, s.publicFeedClient, name)
	if err != nil {
		writeJSONStatus(w, http.StatusBadGateway, map[string]any{"error": err.Error()})
		return
	}

	writeJSON(w, map[string]any{
		"blog":  name,
		"title": title,
		"posts": posts,
		"start": start,
		"more":  len(posts) > start+publicFeedFirstPage,
	})
}

// handleXUser serves /api/x/user?name=<handle> for the X section: the public
// timeline read through the RSS mirrors.
func (s *Server) handleXUser(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(r.URL.Query().Get("name"))
	if name == "" {
		writeJSONStatus(w, http.StatusBadRequest, map[string]any{"error": "missing username"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	posts, title, err := server.FetchXUser(ctx, s.publicFeedClient, name, "")
	if err != nil {
		if errors.Is(err, server.ErrPublicRateLimited) {
			writeJSONStatus(w, http.StatusTooManyRequests, map[string]any{"error": err.Error(), "code": "rate_limited"})
			return
		}
		writeJSONStatus(w, http.StatusBadGateway, map[string]any{"error": err.Error()})
		return
	}

	writeJSON(w, map[string]any{
		"title": title,
		"posts": posts,
		"next":  "",
	})
}

func writeJSONStatus(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
