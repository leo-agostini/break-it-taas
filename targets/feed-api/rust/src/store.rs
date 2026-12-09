//! In-memory social graph. Seed parameters and caps from ../../SPEC.md.
//!
//! Tokio runs handlers on several threads, so the store lives behind a
//! `RwLock` (see main.rs): feeds read in parallel, creates and likes write.

use std::collections::{HashMap, VecDeque};
use std::time::{SystemTime, UNIX_EPOCH};

pub const USER_COUNT: u64 = 1000;
pub const FOLLOWS_PER_USER: u64 = 50;
const FOLLOW_STRIDE: u64 = 37;
pub const SEED_POST_COUNT: u64 = 10000;
pub const POSTS_PER_AUTHOR_CAP: usize = 100;
/// 2026-01-01T00:00:00Z in Unix milliseconds.
const SEED_EPOCH_MS: i64 = 1_767_225_600_000;

#[derive(Debug, PartialEq, Eq)]
pub struct NotFound(pub &'static str);

#[derive(Clone, Debug)]
pub struct Post {
    pub id: u64,
    pub author_id: u64,
    pub text: String,
    pub likes: u64,
    pub created_at: i64, // Unix milliseconds
}

pub fn user_exists(user_id: u64) -> bool {
    (1..=USER_COUNT).contains(&user_id)
}

pub fn user_name(user_id: u64) -> String {
    format!("user{user_id}")
}

/// Feed order: createdAt desc, then id desc.
fn newest_first(a: &Post, b: &Post) -> std::cmp::Ordering {
    b.created_at.cmp(&a.created_at).then(b.id.cmp(&a.id))
}

pub struct Store {
    pub following: Vec<Vec<u64>>, // index = user id; index 0 unused
    pub posts: HashMap<u64, Post>,
    pub by_author: Vec<VecDeque<u64>>, // post ids per author, oldest first
    next_id: u64,
}

impl Store {
    pub fn new() -> Self {
        let users = USER_COUNT as usize + 1;
        let mut store = Store {
            following: vec![Vec::new(); users],
            posts: HashMap::with_capacity(SEED_POST_COUNT as usize),
            by_author: vec![VecDeque::new(); users],
            next_id: SEED_POST_COUNT + 1,
        };
        for user_id in 1..=USER_COUNT {
            store.following[user_id as usize] = (1..=FOLLOWS_PER_USER)
                .map(|k| (user_id - 1 + FOLLOW_STRIDE * k) % USER_COUNT + 1)
                .collect();
        }
        for id in 1..=SEED_POST_COUNT {
            let author_id = (id - 1) % USER_COUNT + 1;
            store.posts.insert(
                id,
                Post {
                    id,
                    author_id,
                    text: format!("Post {id} by {}", user_name(author_id)),
                    likes: id % 50,
                    created_at: SEED_EPOCH_MS + id as i64 * 60_000,
                },
            );
            store.by_author[author_id as usize].push_back(id);
        }
        store
    }

    pub fn following_count(&self, user_id: u64) -> Result<usize, NotFound> {
        if !user_exists(user_id) {
            return Err(NotFound("user not found"));
        }
        Ok(self.following[user_id as usize].len())
    }

    pub fn post(&self, id: u64) -> Result<Post, NotFound> {
        self.posts.get(&id).cloned().ok_or(NotFound("post not found"))
    }

    /// Up to `limit` of the newest qualifying posts per followed author,
    /// merged, sorted by (createdAt desc, id desc), cut to `limit`.
    /// `before == 0` means no cursor.
    pub fn feed(&self, user_id: u64, limit: usize, before: u64) -> Result<Vec<Post>, NotFound> {
        if !user_exists(user_id) {
            return Err(NotFound("user not found"));
        }
        let mut candidates = Vec::with_capacity(limit * FOLLOWS_PER_USER as usize);
        for &author_id in &self.following[user_id as usize] {
            let newest = self.by_author[author_id as usize]
                .iter()
                .rev()
                .filter(|&&id| before == 0 || id < before)
                .take(limit);
            candidates.extend(newest.map(|id| self.posts[id].clone()));
        }
        candidates.sort_by(newest_first);
        candidates.truncate(limit);
        Ok(candidates)
    }

    /// Evicts the author's oldest post once they hold more than the cap.
    pub fn create_post(&mut self, author_id: u64, text: String) -> Result<Post, NotFound> {
        if !user_exists(author_id) {
            return Err(NotFound("author not found"));
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock after 1970")
            .as_millis() as i64;
        let post = Post {
            id: self.next_id,
            author_id,
            text,
            likes: 0,
            created_at: now,
        };
        self.next_id += 1;
        self.posts.insert(post.id, post.clone());
        let ids = &mut self.by_author[author_id as usize];
        ids.push_back(post.id);
        if ids.len() > POSTS_PER_AUTHOR_CAP {
            if let Some(oldest) = ids.pop_front() {
                self.posts.remove(&oldest);
            }
        }
        Ok(post)
    }

    pub fn like(&mut self, post_id: u64, user_id: u64) -> Result<u64, NotFound> {
        if !user_exists(user_id) {
            return Err(NotFound("user not found"));
        }
        let post = self.posts.get_mut(&post_id).ok_or(NotFound("post not found"))?;
        post.likes += 1;
        Ok(post.likes)
    }
}

/// ISO 8601 UTC with milliseconds, e.g. 2026-01-01T00:07:00.000Z.
/// Days-to-civil conversion from Howard Hinnant's date algorithms.
pub fn format_ms(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let millis = ms.rem_euclid(1000);
    let days = secs.div_euclid(86_400);
    let day_secs = secs.rem_euclid(86_400);

    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);

    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{millis:03}Z",
        day_secs / 3600,
        day_secs % 3600 / 60,
        day_secs % 60
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const SEED_POSTS_PER_USER: u64 = SEED_POST_COUNT / USER_COUNT;

    #[test]
    fn every_user_follows_fifty_distinct_others() {
        let store = Store::new();
        for user_id in [1u64, 42, 1000] {
            let follows = &store.following[user_id as usize];
            let distinct: std::collections::HashSet<_> = follows.iter().collect();
            assert_eq!(follows.len(), 50);
            assert_eq!(distinct.len(), 50);
            assert!(!follows.contains(&user_id));
        }
    }

    /// The per-author take + merge must equal sorting every followed post.
    #[test]
    fn feed_matches_the_brute_force() {
        let mut store = Store::new();
        for _ in 0..30 {
            store.create_post(79, "new".into()).unwrap(); // 79 is followed by 42
        }
        for before in [0u64, 9500, 10015] {
            let mut all: Vec<Post> = store.following[42]
                .iter()
                .flat_map(|&a| store.by_author[a as usize].iter())
                .filter(|&&id| before == 0 || id < before)
                .map(|id| store.posts[id].clone())
                .collect();
            all.sort_by(newest_first);

            let feed = store.feed(42, 20, before).unwrap();

            let got: Vec<u64> = feed.iter().map(|p| p.id).collect();
            let want: Vec<u64> = all.iter().take(20).map(|p| p.id).collect();
            assert_eq!(got, want, "before={before}");
        }
    }

    #[test]
    fn creating_past_the_cap_evicts_the_oldest_post() {
        let mut store = Store::new();
        let extra = POSTS_PER_AUTHOR_CAP - SEED_POSTS_PER_USER as usize + 1;
        let created: Vec<Post> = (0..extra)
            .map(|_| store.create_post(600, "cap".into()).unwrap())
            .collect();

        assert!(!store.posts.contains_key(&600));
        assert!(store.posts.contains_key(&1600));
        assert!(store.posts.contains_key(&created[0].id));
        assert_eq!(store.by_author[600].len(), POSTS_PER_AUTHOR_CAP);
    }

    #[test]
    fn unknown_users_and_posts_are_not_found() {
        let mut store = Store::new();
        assert!(store.feed(1001, 20, 0).is_err());
        assert!(store.create_post(0, "x".into()).is_err());
        assert!(store.like(999_999, 1).is_err());
    }

    #[test]
    fn formats_seed_timestamps() {
        assert_eq!(format_ms(SEED_EPOCH_MS + 7 * 60_000), "2026-01-01T00:07:00.000Z");
        assert_eq!(format_ms(SEED_EPOCH_MS + 10_000 * 60_000), "2026-01-07T22:40:00.000Z");
        assert_eq!(format_ms(951_782_400_123), "2000-02-29T00:00:00.123Z");
    }
}
