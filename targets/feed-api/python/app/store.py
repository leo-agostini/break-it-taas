"""In-memory social graph. Seed parameters and caps from ../../SPEC.md.

Every handler is ``async def`` and runs on Uvicorn's single event loop, so the
store needs no lock: each method runs to completion before another request
touches it.
"""

from collections import deque
from dataclasses import dataclass
from datetime import UTC, datetime
import time

USER_COUNT = 1000
FOLLOWS_PER_USER = 50
FOLLOW_STRIDE = 37
SEED_POST_COUNT = 10000
SEED_POSTS_PER_USER = SEED_POST_COUNT // USER_COUNT
POSTS_PER_AUTHOR_CAP = 100
SEED_EPOCH_MS = int(datetime(2026, 1, 1, tzinfo=UTC).timestamp()) * 1000


class NotFound(Exception):
    pass


@dataclass(slots=True)
class Post:
    id: int
    author_id: int
    text: str
    likes: int
    created_at: int  # Unix milliseconds


def user_exists(user_id: int) -> bool:
    return 1 <= user_id <= USER_COUNT


def user_name(user_id: int) -> str:
    return f"user{user_id}"


def sort_key(post: Post) -> tuple[int, int]:
    """Feed order: createdAt desc, then id desc."""
    return (-post.created_at, -post.id)


class Store:
    def __init__(self) -> None:
        self.following: dict[int, list[int]] = {}
        self.posts: dict[int, Post] = {}
        # Post ids per author, oldest first.
        self.by_author: dict[int, deque[int]] = {}
        self.next_id = SEED_POST_COUNT + 1

        for user_id in range(1, USER_COUNT + 1):
            self.following[user_id] = [
                (user_id - 1 + FOLLOW_STRIDE * k) % USER_COUNT + 1
                for k in range(1, FOLLOWS_PER_USER + 1)
            ]
            self.by_author[user_id] = deque()
        for post_id in range(1, SEED_POST_COUNT + 1):
            author_id = (post_id - 1) % USER_COUNT + 1
            self.posts[post_id] = Post(
                id=post_id,
                author_id=author_id,
                text=f"Post {post_id} by {user_name(author_id)}",
                likes=post_id % 50,
                created_at=SEED_EPOCH_MS + post_id * 60_000,
            )
            self.by_author[author_id].append(post_id)

    def following_count(self, user_id: int) -> int:
        if not user_exists(user_id):
            raise NotFound("user not found")
        return len(self.following[user_id])

    def post(self, post_id: int) -> Post:
        try:
            return self.posts[post_id]
        except KeyError:
            raise NotFound("post not found") from None

    def feed(self, user_id: int, limit: int, before: int) -> list[Post]:
        """Up to ``limit`` of the newest qualifying posts per followed author,
        merged, sorted by (createdAt desc, id desc), cut to ``limit``.
        ``before == 0`` means no cursor."""
        if not user_exists(user_id):
            raise NotFound("user not found")

        candidates: list[Post] = []
        for author_id in self.following[user_id]:
            taken = 0
            for post_id in reversed(self.by_author[author_id]):
                if taken == limit:
                    break
                if before and post_id >= before:
                    continue
                candidates.append(self.posts[post_id])
                taken += 1
        candidates.sort(key=sort_key)
        return candidates[:limit]

    def create_post(self, author_id: int, text: str) -> Post:
        """Evicts the author's oldest post once they hold more than the cap."""
        if not user_exists(author_id):
            raise NotFound("author not found")

        post = Post(
            id=self.next_id,
            author_id=author_id,
            text=text,
            likes=0,
            created_at=time.time_ns() // 1_000_000,
        )
        self.next_id += 1
        self.posts[post.id] = post
        ids = self.by_author[author_id]
        ids.append(post.id)
        if len(ids) > POSTS_PER_AUTHOR_CAP:
            del self.posts[ids.popleft()]
        return post

    def like(self, post_id: int, user_id: int) -> int:
        if not user_exists(user_id):
            raise NotFound("user not found")
        post = self.post(post_id)
        post.likes += 1
        return post.likes
