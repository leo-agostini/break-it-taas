// In-memory social graph. Seed parameters and caps from ../../SPEC.md.
//
// Node runs this on one thread, so there is no locking: every method runs to
// completion before another request touches the store.

export const USER_COUNT = 1000;
export const FOLLOWS_PER_USER = 50;
const FOLLOW_STRIDE = 37;
export const SEED_POST_COUNT = 10000;
export const SEED_POSTS_PER_USER = SEED_POST_COUNT / USER_COUNT;
export const POSTS_PER_AUTHOR_CAP = 100;
const SEED_EPOCH = Date.UTC(2026, 0, 1);

export class NotFoundError extends Error {}

export const userExists = (userId) => userId >= 1 && userId <= USER_COUNT;
export const userName = (userId) => `user${userId}`;

/** Sort order of a feed: createdAt desc, then id desc. */
export const newer = (a, b) =>
  a.createdAt !== b.createdAt ? a.createdAt > b.createdAt : a.id > b.id;

export class Store {
  constructor() {
    /** @type {Map<number, number[]>} */
    this.following = new Map();
    /** @type {Map<number, {id, authorId, text, likes, createdAt}>} */
    this.posts = new Map();
    /** Post ids per author, oldest first. @type {Map<number, number[]>} */
    this.byAuthor = new Map();
    this.nextId = SEED_POST_COUNT + 1;

    for (let userId = 1; userId <= USER_COUNT; userId++) {
      const follows = [];
      for (let k = 1; k <= FOLLOWS_PER_USER; k++) {
        follows.push(((userId - 1 + FOLLOW_STRIDE * k) % USER_COUNT) + 1);
      }
      this.following.set(userId, follows);
      this.byAuthor.set(userId, []);
    }
    for (let id = 1; id <= SEED_POST_COUNT; id++) {
      const authorId = ((id - 1) % USER_COUNT) + 1;
      this.posts.set(id, {
        id,
        authorId,
        text: `Post ${id} by ${userName(authorId)}`,
        likes: id % 50,
        createdAt: SEED_EPOCH + id * 60_000,
      });
      this.byAuthor.get(authorId).push(id);
    }
  }

  followingCount(userId) {
    if (!userExists(userId)) throw new NotFoundError('user not found');
    return this.following.get(userId).length;
  }

  post(id) {
    const post = this.posts.get(id);
    if (!post) throw new NotFoundError('post not found');
    return post;
  }

  /**
   * Up to `limit` of the newest qualifying posts per followed author, merged,
   * sorted by (createdAt desc, id desc), cut to `limit`. before = 0: no cursor.
   */
  feed(userId, limit, before) {
    if (!userExists(userId)) throw new NotFoundError('user not found');

    const candidates = [];
    for (const authorId of this.following.get(userId)) {
      const ids = this.byAuthor.get(authorId);
      let taken = 0;
      for (let i = ids.length - 1; i >= 0 && taken < limit; i--) {
        if (before !== 0 && ids[i] >= before) continue;
        candidates.push(this.posts.get(ids[i]));
        taken++;
      }
    }
    candidates.sort((a, b) => (newer(a, b) ? -1 : 1));
    return candidates.slice(0, limit);
  }

  /** Evicts the author's oldest post once they hold more than the cap. */
  createPost(authorId, text) {
    if (!userExists(authorId)) throw new NotFoundError('author not found');

    const post = {
      id: this.nextId++,
      authorId,
      text,
      likes: 0,
      createdAt: Date.now(),
    };
    this.posts.set(post.id, post);
    const ids = this.byAuthor.get(authorId);
    ids.push(post.id);
    if (ids.length > POSTS_PER_AUTHOR_CAP) {
      this.posts.delete(ids.shift());
    }
    return post;
  }

  like(postId, userId) {
    if (!userExists(userId)) throw new NotFoundError('user not found');
    const post = this.post(postId);
    post.likes += 1;
    return post.likes;
  }
}
