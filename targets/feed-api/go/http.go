package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	defaultFeedLimit = 20
	maxFeedLimit     = 100
	maxTextLength    = 280
	maxBodyBytes     = 64 << 10
)

type postJSON struct {
	ID         int    `json:"id"`
	AuthorID   int    `json:"authorId"`
	AuthorName string `json:"authorName"`
	Text       string `json:"text"`
	Likes      int    `json:"likes"`
	CreatedAt  string `json:"createdAt"`
}

func toJSON(p Post) postJSON {
	return postJSON{
		ID:         p.ID,
		AuthorID:   p.AuthorID,
		AuthorName: userName(p.AuthorID),
		Text:       p.Text,
		Likes:      p.Likes,
		CreatedAt:  time.UnixMilli(p.CreatedAt).UTC().Format("2006-01-02T15:04:05.000Z"),
	}
}

func newRouter(store *Store) http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "impl": "go"})
	})

	mux.HandleFunc("GET /users/{id}", func(w http.ResponseWriter, r *http.Request) {
		id, ok := positiveInt(r.PathValue("id"))
		if !ok {
			invalid(w, "id must be a positive integer")
			return
		}
		count, err := store.Following(id)
		if err != nil {
			notFound(w, "user not found")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"id": id, "name": userName(id), "followingCount": count,
		})
	})

	mux.HandleFunc("GET /feed", func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		userID, ok := positiveInt(query.Get("userId"))
		if !ok {
			invalid(w, "userId must be a positive integer")
			return
		}
		limit := defaultFeedLimit
		if raw := query.Get("limit"); raw != "" {
			limit, ok = positiveInt(raw)
			if !ok || limit > maxFeedLimit {
				invalid(w, "limit must be an integer from 1 to 100")
				return
			}
		}
		before := 0
		if raw := query.Get("before"); raw != "" {
			if before, ok = positiveInt(raw); !ok {
				invalid(w, "before must be a positive integer")
				return
			}
		}

		posts, err := store.Feed(userID, limit, before)
		if err != nil {
			notFound(w, "user not found")
			return
		}
		out := make([]postJSON, len(posts))
		for i, p := range posts {
			out[i] = toJSON(p)
		}
		var nextBefore any
		if len(posts) == limit {
			nextBefore = posts[len(posts)-1].ID
		}
		writeJSON(w, http.StatusOK, map[string]any{"posts": out, "nextBefore": nextBefore})
	})

	mux.HandleFunc("GET /posts/{id}", func(w http.ResponseWriter, r *http.Request) {
		id, ok := positiveInt(r.PathValue("id"))
		if !ok {
			invalid(w, "id must be a positive integer")
			return
		}
		post, err := store.Post(id)
		if err != nil {
			notFound(w, "post not found")
			return
		}
		writeJSON(w, http.StatusOK, toJSON(post))
	})

	mux.HandleFunc("POST /posts", func(w http.ResponseWriter, r *http.Request) {
		body, ok := readObject(w, r)
		if !ok {
			return
		}
		authorID, ok := intField(body, "authorId")
		if !ok {
			invalid(w, "authorId must be a positive integer")
			return
		}
		text, ok := textField(body, "text")
		if !ok {
			invalid(w, "text must be 1 to 280 characters")
			return
		}
		post, err := store.CreatePost(authorID, text)
		if err != nil {
			notFound(w, "author not found")
			return
		}
		writeJSON(w, http.StatusCreated, toJSON(post))
	})

	mux.HandleFunc("POST /posts/{id}/likes", func(w http.ResponseWriter, r *http.Request) {
		postID, ok := positiveInt(r.PathValue("id"))
		if !ok {
			invalid(w, "id must be a positive integer")
			return
		}
		body, ok := readObject(w, r)
		if !ok {
			return
		}
		userID, ok := intField(body, "userId")
		if !ok {
			invalid(w, "userId must be a positive integer")
			return
		}
		likes, err := store.Like(postID, userID)
		if err != nil {
			notFound(w, "post or user not found")
			return
		}
		writeJSON(w, http.StatusOK, map[string]int{"postId": postID, "likes": likes})
	})

	return mux
}

// positiveInt accepts only plain decimal digits, so "1.5", "-1" and "+1" fail.
func positiveInt(raw string) (int, bool) {
	if raw == "" || strings.TrimLeft(raw, "0123456789") != "" {
		return 0, false
	}
	value, err := strconv.Atoi(raw)
	return value, err == nil && value > 0
}

// readObject decodes the body as a JSON object, keeping numbers exact so that
// 1.5 and "5" can be told apart from integers.
func readObject(w http.ResponseWriter, r *http.Request) (map[string]any, bool) {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	if err != nil {
		invalid(w, "body is too large or unreadable")
		return nil, false
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var body map[string]any
	if err := decoder.Decode(&body); err != nil || body == nil {
		invalid(w, "body must be a JSON object")
		return nil, false
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		invalid(w, "body must be a single JSON object")
		return nil, false
	}
	return body, true
}

func intField(body map[string]any, name string) (int, bool) {
	number, ok := body[name].(json.Number)
	if !ok {
		return 0, false
	}
	return positiveInt(number.String())
}

func textField(body map[string]any, name string) (string, bool) {
	text, ok := body[name].(string)
	if !ok {
		return "", false
	}
	text = strings.TrimSpace(text)
	length := utf8.RuneCountInString(text)
	return text, length >= 1 && length <= maxTextLength
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{
		"error": map[string]string{"code": code, "message": message},
	})
}

func invalid(w http.ResponseWriter, message string) {
	writeError(w, http.StatusBadRequest, "INVALID_REQUEST", message)
}

func notFound(w http.ResponseWriter, message string) {
	writeError(w, http.StatusNotFound, "NOT_FOUND", message)
}
