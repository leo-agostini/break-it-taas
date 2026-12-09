// Feed API, Node implementation (Fastify). Contract: ../../SPEC.md.
import Fastify from 'fastify';
import { NotFoundError, Store, userName } from './store.js';

const DEFAULT_FEED_LIMIT = 20;
const MAX_FEED_LIMIT = 100;
const MAX_TEXT_LENGTH = 280;

class InvalidRequest extends Error {}

/** Plain decimal digits only, so "1.5", "-1" and "+1" fail. */
function positiveInt(raw, name) {
  if (typeof raw === 'string' && /^\d+$/.test(raw)) {
    const value = Number(raw);
    if (Number.isSafeInteger(value) && value > 0) return value;
  }
  throw new InvalidRequest(`${name} must be a positive integer`);
}

function intField(body, name) {
  const value = body[name];
  if (Number.isSafeInteger(value) && value > 0) return value;
  throw new InvalidRequest(`${name} must be a positive integer`);
}

function textField(body, name) {
  const value = body[name];
  if (typeof value === 'string') {
    const text = value.trim();
    const length = [...text].length; // code points, not UTF-16 units
    if (length >= 1 && length <= MAX_TEXT_LENGTH) return text;
  }
  throw new InvalidRequest(`${name} must be 1 to 280 characters`);
}

function objectBody(body) {
  if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
    return body;
  }
  throw new InvalidRequest('body must be a JSON object');
}

const toJson = (post) => ({
  id: post.id,
  authorId: post.authorId,
  authorName: userName(post.authorId),
  text: post.text,
  likes: post.likes,
  createdAt: new Date(post.createdAt).toISOString(),
});

export function buildApp(store = new Store()) {
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });

  // Every error leaves in the contract's shape, including Fastify's own
  // (malformed JSON, wrong content type, empty body).
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof NotFoundError) {
      return reply
        .code(404)
        .send({ error: { code: 'NOT_FOUND', message: error.message } });
    }
    if (error instanceof InvalidRequest || error.statusCode < 500) {
      return reply
        .code(400)
        .send({ error: { code: 'INVALID_REQUEST', message: error.message } });
    }
    reply.log.error(error);
    return reply
      .code(500)
      .send({ error: { code: 'INTERNAL', message: 'internal error' } });
  });

  app.get('/health', async () => ({ status: 'ok', impl: 'node' }));

  app.get('/users/:id', async (request) => {
    const id = positiveInt(request.params.id, 'id');
    const followingCount = store.followingCount(id);
    return { id, name: userName(id), followingCount };
  });

  app.get('/feed', async (request) => {
    const { userId: rawUser, limit: rawLimit, before: rawBefore } =
      request.query;
    const userId = positiveInt(rawUser, 'userId');
    const limit =
      rawLimit === undefined
        ? DEFAULT_FEED_LIMIT
        : positiveInt(rawLimit, 'limit');
    if (limit > MAX_FEED_LIMIT) {
      throw new InvalidRequest('limit must be an integer from 1 to 100');
    }
    const before =
      rawBefore === undefined ? 0 : positiveInt(rawBefore, 'before');

    const posts = store.feed(userId, limit, before);
    return {
      posts: posts.map(toJson),
      nextBefore: posts.length === limit ? posts[posts.length - 1].id : null,
    };
  });

  app.get('/posts/:id', async (request) =>
    toJson(store.post(positiveInt(request.params.id, 'id'))),
  );

  app.post('/posts', async (request, reply) => {
    const body = objectBody(request.body);
    const authorId = intField(body, 'authorId');
    const text = textField(body, 'text');
    reply.code(201);
    return toJson(store.createPost(authorId, text));
  });

  app.post('/posts/:id/likes', async (request) => {
    const postId = positiveInt(request.params.id, 'id');
    const userId = intField(objectBody(request.body), 'userId');
    return { postId, likes: store.like(postId, userId) };
  });

  return app;
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 8080);
  const app = buildApp();
  await app.listen({ host: '0.0.0.0', port });
  console.log(`feed-node listening on :${port}`);
}
