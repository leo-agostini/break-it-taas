// Contract suite for the feed API. Runs against any implementation:
//
//   FEED_BASE_URL=http://localhost:8082 node --test targets/feed-api/contract/feed.contract.test.mjs
//
// Keep this a single file: the server's state is shared, and node --test runs
// separate files concurrently.
//
// Re-runnable against a live instance: writes only touch authors 500 and 600
// (and likes on post 7), and no assertion on seed data reads those.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const BASE = (process.env.FEED_BASE_URL ?? 'http://localhost:8080').replace(
  /\/$/,
  '',
);

// ── Seed oracle: the formulas from SPEC.md ───────────────────────────────────

const USERS = 1000;
const SEED_POSTS = 10000;
const SEED_EPOCH = Date.UTC(2026, 0, 1);

const following = (userId) =>
  Array.from(
    { length: 50 },
    (_, index) => ((userId - 1 + 37 * (index + 1)) % USERS) + 1,
  );

const seedPost = (id) => {
  const authorId = ((id - 1) % USERS) + 1;
  return {
    id,
    authorId,
    authorName: `user${authorId}`,
    text: `Post ${id} by user${authorId}`,
    likes: id % 50,
    createdAt: new Date(SEED_EPOCH + id * 60_000).toISOString(),
  };
};

/** Every seed post in user's feed, newest first. */
const seedFeed = (userId) =>
  following(userId)
    .flatMap((authorId) =>
      Array.from({ length: 10 }, (_, index) => authorId + index * USERS),
    )
    .sort((a, b) => b - a)
    .map(seedPost);

// ── HTTP helpers ─────────────────────────────────────────────────────────────

async function call(method, path, { json, raw } = {}) {
  const init = { method, headers: {} };
  if (json !== undefined) {
    init.body = JSON.stringify(json);
    init.headers['content-type'] = 'application/json';
  } else if (raw !== undefined) {
    init.body = raw;
    init.headers['content-type'] = 'application/json';
  }
  const response = await fetch(`${BASE}${path}`, init);
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  return { status: response.status, headers: response.headers, body };
}

const get = (path) => call('GET', path);
const post = (path, json) => call('POST', path, { json });

function assertJson(response) {
  assert.match(
    response.headers.get('content-type') ?? '',
    /^application\/json/,
    'responses are JSON',
  );
}

function assertError(response, status, code) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assertJson(response);
  assert.equal(response.body?.error?.code, code);
  assert.equal(typeof response.body.error.message, 'string');
}

// ── Contract ─────────────────────────────────────────────────────────────────

describe('GET /health', () => {
  it('reports ok and which implementation answered', async () => {
    const response = await get('/health');

    assert.equal(response.status, 200);
    assertJson(response);
    assert.equal(response.body.status, 'ok');
    assert.ok(
      ['node', 'go', 'python', 'rust'].includes(response.body.impl),
      `unexpected impl ${response.body.impl}`,
    );
  });
});

describe('GET /users/{id}', () => {
  it('returns a seed user', async () => {
    const response = await get('/users/42');

    assert.equal(response.status, 200);
    assertJson(response);
    assert.deepEqual(response.body, {
      id: 42,
      name: 'user42',
      followingCount: 50,
    });
  });

  it('knows the last seed user', async () => {
    const response = await get('/users/1000');

    assert.equal(response.status, 200);
    assert.equal(response.body.name, 'user1000');
  });

  it('is a 404 past the seed', async () => {
    assertError(await get('/users/1001'), 404, 'NOT_FOUND');
  });

  for (const id of ['abc', '0', '-1', '1.5']) {
    it(`rejects the id "${id}"`, async () => {
      assertError(await get(`/users/${id}`), 400, 'INVALID_REQUEST');
    });
  }
});

describe('GET /posts/{id}', () => {
  it('returns a seed post with every field', async () => {
    const response = await get('/posts/8');

    assert.equal(response.status, 200);
    assertJson(response);
    assert.deepEqual(response.body, seedPost(8));
  });

  it('dates seed posts one minute apart from 2026-01-01', async () => {
    const response = await get('/posts/10000');

    assert.equal(response.body.createdAt, '2026-01-07T22:40:00.000Z');
    assert.equal(response.body.authorId, 1000);
    assert.equal(response.body.likes, 0);
  });

  it('is a 404 for an unknown post', async () => {
    assertError(await get('/posts/999999'), 404, 'NOT_FOUND');
  });

  it('rejects a non-numeric id', async () => {
    assertError(await get('/posts/abc'), 400, 'INVALID_REQUEST');
  });
});

describe('GET /feed', () => {
  const expected = seedFeed(42);

  it('returns the 20 newest posts of followed users by default', async () => {
    const response = await get('/feed?userId=42');

    assert.equal(response.status, 200);
    assertJson(response);
    assert.deepEqual(response.body.posts, expected.slice(0, 20));
    assert.equal(response.body.nextBefore, expected[19].id);
  });

  it('pages with before', async () => {
    const response = await get(`/feed?userId=42&before=${expected[19].id}`);

    assert.deepEqual(response.body.posts, expected.slice(20, 40));
    assert.equal(response.body.nextBefore, expected[39].id);
  });

  it('honours limit up to 100', async () => {
    const response = await get('/feed?userId=42&limit=100');

    assert.deepEqual(
      response.body.posts.map((p) => p.id),
      expected.slice(0, 100).map((p) => p.id),
    );
  });

  it('ends with a short page and a null cursor', async () => {
    const response = await get(`/feed?userId=42&before=${expected[495].id}`);

    assert.deepEqual(response.body.posts, expected.slice(496));
    assert.equal(response.body.nextBefore, null);
  });

  it('is empty before the first post', async () => {
    const response = await get('/feed?userId=42&before=1');

    assert.deepEqual(response.body, { posts: [], nextBefore: null });
  });

  it('is a 404 for an unknown user', async () => {
    assertError(await get('/feed?userId=1001'), 404, 'NOT_FOUND');
  });

  for (const query of [
    '',
    '?userId=abc',
    '?userId=42&limit=0',
    '?userId=42&limit=101',
    '?userId=42&limit=ten',
    '?userId=42&before=0',
  ]) {
    it(`rejects "${query || '(no query)'}"`, async () => {
      assertError(await get(`/feed${query}`), 400, 'INVALID_REQUEST');
    });
  }
});

describe('POST /posts', () => {
  it('creates a post, trimming its text', async () => {
    const before = Date.now();
    const response = await post('/posts', {
      authorId: 500,
      text: '  hello feed  ',
    });

    assert.equal(response.status, 201);
    assertJson(response);
    const created = response.body;
    assert.ok(created.id > SEED_POSTS, `id ${created.id} continues the seed`);
    assert.equal(created.authorId, 500);
    assert.equal(created.authorName, 'user500');
    assert.equal(created.text, 'hello feed');
    assert.equal(created.likes, 0);
    assert.match(created.createdAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    const skew = Math.abs(Date.parse(created.createdAt) - before);
    assert.ok(skew < 5 * 60_000, 'createdAt is the server clock');

    const fetched = await get(`/posts/${created.id}`);
    assert.deepEqual(fetched.body, created);
  });

  it("puts the new post first in a follower's feed", async () => {
    // 463 follows 500: 463 - 1 + 37 = 499, plus 1.
    assert.ok(following(463).includes(500));
    const { body: created } = await post('/posts', {
      authorId: 500,
      text: 'fresh',
    });

    const response = await get('/feed?userId=463&limit=1');

    assert.equal(response.body.posts[0].id, created.id);
  });

  it('accepts 280 code points, counting emoji as one each', async () => {
    const ascii = await post('/posts', { authorId: 500, text: 'x'.repeat(280) });
    const emoji = await post('/posts', { authorId: 500, text: '😀'.repeat(280) });

    assert.equal(ascii.status, 201);
    assert.equal(emoji.status, 201);
    assert.equal(emoji.body.text, '😀'.repeat(280));
  });

  it('rejects 281 code points', async () => {
    assertError(
      await post('/posts', { authorId: 500, text: 'x'.repeat(281) }),
      400,
      'INVALID_REQUEST',
    );
  });

  it('is a 404 for an unknown author', async () => {
    assertError(
      await post('/posts', { authorId: 1001, text: 'hi' }),
      404,
      'NOT_FOUND',
    );
  });

  for (const [label, body] of [
    ['blank text', { authorId: 500, text: '   ' }],
    ['non-string text', { authorId: 500, text: 42 }],
    ['missing text', { authorId: 500 }],
    ['string authorId', { authorId: '500', text: 'hi' }],
    ['fractional authorId', { authorId: 1.5, text: 'hi' }],
    ['a JSON array', [1, 2]],
  ]) {
    it(`rejects ${label}`, async () => {
      assertError(await post('/posts', body), 400, 'INVALID_REQUEST');
    });
  }

  it('rejects a body that is not JSON', async () => {
    assertError(
      await call('POST', '/posts', { raw: '{"authorId":' }),
      400,
      'INVALID_REQUEST',
    );
  });
});

describe('POST /posts/{id}/likes', () => {
  it('counts every like and returns the new total', async () => {
    const first = await post('/posts/7/likes', { userId: 1 });
    const second = await post('/posts/7/likes', { userId: 1 });

    assert.equal(first.status, 200);
    assertJson(first);
    assert.equal(first.body.postId, 7);
    assert.equal(second.body.likes, first.body.likes + 1);
    const fetched = await get('/posts/7');
    assert.equal(fetched.body.likes, second.body.likes);
  });

  it('is a 404 for an unknown post', async () => {
    assertError(
      await post('/posts/999999/likes', { userId: 1 }),
      404,
      'NOT_FOUND',
    );
  });

  it('is a 404 for an unknown user', async () => {
    assertError(
      await post('/posts/7/likes', { userId: 1001 }),
      404,
      'NOT_FOUND',
    );
  });

  for (const [label, path, body] of [
    ['a missing userId', '/posts/7/likes', {}],
    ['a string userId', '/posts/7/likes', { userId: 'a' }],
    ['a non-numeric post id', '/posts/abc/likes', { userId: 1 }],
  ]) {
    it(`rejects ${label}`, async () => {
      assertError(await post(path, body), 400, 'INVALID_REQUEST');
    });
  }
});

describe('memory cap', () => {
  it('keeps the newest 100 posts per author, evicting the oldest', async () => {
    // Whatever author 600 had before, 100 new posts replace all of it.
    const created = [];
    for (let index = 0; index < 100; index++) {
      const response = await post('/posts', {
        authorId: 600,
        text: `cap ${index}`,
      });
      assert.equal(response.status, 201);
      created.push(response.body.id);
    }

    assertError(await get('/posts/600'), 404, 'NOT_FOUND');
    assertError(await get('/posts/9600'), 404, 'NOT_FOUND');
    assert.equal((await get(`/posts/${created[0]}`)).status, 200);

    await post('/posts', { authorId: 600, text: 'one more' });

    assertError(await get(`/posts/${created[0]}`), 404, 'NOT_FOUND');
    assert.equal((await get(`/posts/${created[1]}`)).status, 200);
  });
});
