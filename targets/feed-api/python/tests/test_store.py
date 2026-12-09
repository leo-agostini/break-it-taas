import pytest

from app.store import (
    POSTS_PER_AUTHOR_CAP,
    SEED_POSTS_PER_USER,
    NotFound,
    Store,
    sort_key,
)


def test_every_user_follows_fifty_distinct_others():
    store = Store()

    for user_id in (1, 42, 1000):
        follows = store.following[user_id]
        assert len(follows) == 50
        assert len(set(follows)) == 50
        assert user_id not in follows


def test_feed_matches_the_brute_force():
    """The per-author take + merge must equal sorting every followed post."""
    store = Store()
    for _ in range(30):
        store.create_post(79, "new")  # 79 is followed by 42

    for before in (0, 9500, 10015):
        everything = sorted(
            (
                store.posts[post_id]
                for author_id in store.following[42]
                for post_id in store.by_author[author_id]
                if before == 0 or post_id < before
            ),
            key=sort_key,
        )

        feed = store.feed(42, 20, before)

        assert [p.id for p in feed] == [p.id for p in everything[:20]]


def test_creating_past_the_cap_evicts_the_oldest_post():
    store = Store()
    created = [
        store.create_post(600, "cap")
        for _ in range(POSTS_PER_AUTHOR_CAP - SEED_POSTS_PER_USER + 1)
    ]

    assert 600 not in store.posts
    assert 1600 in store.posts
    assert created[0].id in store.posts
    assert len(store.by_author[600]) == POSTS_PER_AUTHOR_CAP


def test_unknown_users_and_posts_raise_not_found():
    store = Store()

    with pytest.raises(NotFound):
        store.feed(1001, 20, 0)
    with pytest.raises(NotFound):
        store.create_post(0, "x")
    with pytest.raises(NotFound):
        store.like(999999, 1)
