package main

import (
	"errors"
	"sort"
	"sync"
	"time"
)

// Seed parameters and caps, from SPEC.md.
const (
	userCount         = 1000
	followsPerUser    = 50
	followStride      = 37
	seedPostCount     = 10000
	seedPostsPerUser  = seedPostCount / userCount
	postsPerAuthorCap = 100
)

var seedEpoch = time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC).UnixMilli()

var errNotFound = errors.New("not found")

type Post struct {
	ID        int
	AuthorID  int
	Text      string
	Likes     int
	CreatedAt int64 // Unix milliseconds
}

// Store holds the whole social graph in memory. Reads take the read lock, so
// feeds run in parallel; creates and likes take the write lock.
type Store struct {
	mu        sync.RWMutex
	following map[int][]int
	posts     map[int]*Post
	byAuthor  map[int][]int // post ids per author, oldest first
	nextID    int
}

func NewStore() *Store {
	s := &Store{
		following: make(map[int][]int, userCount),
		posts:     make(map[int]*Post, seedPostCount),
		byAuthor:  make(map[int][]int, userCount),
		nextID:    seedPostCount + 1,
	}
	for userID := 1; userID <= userCount; userID++ {
		follows := make([]int, followsPerUser)
		for k := 1; k <= followsPerUser; k++ {
			follows[k-1] = (userID-1+followStride*k)%userCount + 1
		}
		s.following[userID] = follows
	}
	for id := 1; id <= seedPostCount; id++ {
		authorID := (id-1)%userCount + 1
		s.posts[id] = &Post{
			ID:        id,
			AuthorID:  authorID,
			Text:      "Post " + itoa(id) + " by " + userName(authorID),
			Likes:     id % 50,
			CreatedAt: seedEpoch + int64(id)*60_000,
		}
		s.byAuthor[authorID] = append(s.byAuthor[authorID], id)
	}
	return s
}

func userExists(userID int) bool { return userID >= 1 && userID <= userCount }

func userName(userID int) string { return "user" + itoa(userID) }

func (s *Store) Following(userID int) (int, error) {
	if !userExists(userID) {
		return 0, errNotFound
	}
	return len(s.following[userID]), nil
}

func (s *Store) Post(id int) (Post, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	post, ok := s.posts[id]
	if !ok {
		return Post{}, errNotFound
	}
	return *post, nil
}

// Feed returns the newest posts by the users userID follows: up to limit of
// the newest qualifying posts per followed author, merged, sorted by
// (CreatedAt desc, ID desc), cut to limit. before = 0 means no cursor.
func (s *Store) Feed(userID, limit, before int) ([]Post, error) {
	if !userExists(userID) {
		return nil, errNotFound
	}
	s.mu.RLock()
	defer s.mu.RUnlock()

	candidates := make([]Post, 0, limit*followsPerUser)
	for _, authorID := range s.following[userID] {
		ids := s.byAuthor[authorID]
		taken := 0
		for i := len(ids) - 1; i >= 0 && taken < limit; i-- {
			if before != 0 && ids[i] >= before {
				continue
			}
			candidates = append(candidates, *s.posts[ids[i]])
			taken++
		}
	}
	sort.Slice(candidates, func(i, j int) bool {
		return newer(candidates[i], candidates[j])
	})
	if len(candidates) > limit {
		candidates = candidates[:limit]
	}
	return candidates, nil
}

func newer(a, b Post) bool {
	if a.CreatedAt != b.CreatedAt {
		return a.CreatedAt > b.CreatedAt
	}
	return a.ID > b.ID
}

// CreatePost appends a post to its author, evicting the author's oldest post
// once they hold more than postsPerAuthorCap.
func (s *Store) CreatePost(authorID int, text string) (Post, error) {
	if !userExists(authorID) {
		return Post{}, errNotFound
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	post := &Post{
		ID:        s.nextID,
		AuthorID:  authorID,
		Text:      text,
		CreatedAt: time.Now().UnixMilli(),
	}
	s.nextID++
	s.posts[post.ID] = post

	ids := append(s.byAuthor[authorID], post.ID)
	if len(ids) > postsPerAuthorCap {
		delete(s.posts, ids[0])
		ids = ids[1:]
	}
	s.byAuthor[authorID] = ids
	return *post, nil
}

func (s *Store) Like(postID, userID int) (int, error) {
	if !userExists(userID) {
		return 0, errNotFound
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	post, ok := s.posts[postID]
	if !ok {
		return 0, errNotFound
	}
	post.Likes++
	return post.Likes, nil
}
