package main

import (
	"sort"
	"testing"
)

func TestSeedFollowsFiftyDistinctOthers(t *testing.T) {
	store := NewStore()

	for _, userID := range []int{1, 42, 1000} {
		follows := store.following[userID]
		seen := map[int]bool{}
		for _, followed := range follows {
			if followed == userID {
				t.Fatalf("user %d follows themselves", userID)
			}
			seen[followed] = true
		}
		if len(follows) != 50 || len(seen) != 50 {
			t.Fatalf("user %d follows %d (%d distinct), want 50", userID, len(follows), len(seen))
		}
	}
}

// The merge must equal the brute force: every post by a followed author,
// sorted by (createdAt desc, id desc), cut to limit.
func TestFeedMatchesBruteForce(t *testing.T) {
	store := NewStore()
	for i := 0; i < 30; i++ {
		if _, err := store.CreatePost(79, "new"); err != nil { // 79 is followed by 42
			t.Fatal(err)
		}
	}

	for _, before := range []int{0, 9500, 10015} {
		got, err := store.Feed(42, 20, before)
		if err != nil {
			t.Fatal(err)
		}

		var all []Post
		for _, authorID := range store.following[42] {
			for _, id := range store.byAuthor[authorID] {
				if before == 0 || id < before {
					all = append(all, *store.posts[id])
				}
			}
		}
		sort.Slice(all, func(i, j int) bool { return newer(all[i], all[j]) })
		want := all[:20]

		for i := range want {
			if got[i].ID != want[i].ID {
				t.Fatalf("before=%d: post %d is %d, want %d", before, i, got[i].ID, want[i].ID)
			}
		}
	}
}

func TestCreatePostEvictsBeyondCap(t *testing.T) {
	store := NewStore()

	var first int
	for i := 0; i < postsPerAuthorCap-seedPostsPerUser+1; i++ {
		post, err := store.CreatePost(600, "cap")
		if err != nil {
			t.Fatal(err)
		}
		if i == 0 {
			first = post.ID
		}
	}

	if _, ok := store.posts[600]; ok {
		t.Fatal("oldest seed post 600 should be evicted")
	}
	if _, ok := store.posts[1600]; !ok {
		t.Fatal("seed post 1600 should remain")
	}
	if _, ok := store.posts[first]; !ok {
		t.Fatal("first created post should remain")
	}
	if got := len(store.byAuthor[600]); got != postsPerAuthorCap {
		t.Fatalf("author has %d posts, want %d", got, postsPerAuthorCap)
	}
}
