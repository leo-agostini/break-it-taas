import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  NotFoundError,
  POSTS_PER_AUTHOR_CAP,
  SEED_POSTS_PER_USER,
  Store,
  newer,
} from '../src/store.js';

test('every user follows 50 distinct others', () => {
  const store = new Store();

  for (const userId of [1, 42, 1000]) {
    const follows = store.following.get(userId);
    assert.equal(follows.length, 50);
    assert.equal(new Set(follows).size, 50);
    assert.ok(!follows.includes(userId));
  }
});

// The per-author take + merge must equal the brute force over every post.
test('feed matches the brute force', () => {
  const store = new Store();
  for (let i = 0; i < 30; i++) {
    store.createPost(79, 'new'); // 79 is followed by 42
  }

  for (const before of [0, 9500, 10015]) {
    const all = store.following
      .get(42)
      .flatMap((authorId) => store.byAuthor.get(authorId))
      .filter((id) => before === 0 || id < before)
      .map((id) => store.posts.get(id))
      .sort((a, b) => (newer(a, b) ? -1 : 1));

    const feed = store.feed(42, 20, before);

    assert.deepEqual(
      feed.map((post) => post.id),
      all.slice(0, 20).map((post) => post.id),
    );
  }
});

test('creating past the cap evicts the oldest post', () => {
  const store = new Store();
  let first;
  for (let i = 0; i < POSTS_PER_AUTHOR_CAP - SEED_POSTS_PER_USER + 1; i++) {
    const post = store.createPost(600, 'cap');
    first ??= post.id;
  }

  assert.equal(store.posts.has(600), false);
  assert.equal(store.posts.has(1600), true);
  assert.equal(store.posts.has(first), true);
  assert.equal(store.byAuthor.get(600).length, POSTS_PER_AUTHOR_CAP);
});

test('unknown users and posts raise NotFoundError', () => {
  const store = new Store();

  assert.throws(() => store.feed(1001, 20, 0), NotFoundError);
  assert.throws(() => store.createPost(0, 'x'), NotFoundError);
  assert.throws(() => store.like(999999, 1), NotFoundError);
});
