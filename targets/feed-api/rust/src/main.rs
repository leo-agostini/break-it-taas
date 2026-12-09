//! Feed API, Rust implementation (Axum). Contract: ../../SPEC.md.

mod store;

use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Serialize;
use serde_json::{json, Map, Value};

use store::{format_ms, user_name, NotFound, Post, Store};

const DEFAULT_FEED_LIMIT: usize = 20;
const MAX_FEED_LIMIT: usize = 100;
const MAX_TEXT_LENGTH: usize = 280;

type Shared = Arc<RwLock<Store>>;

enum ApiError {
    Invalid(&'static str),
    NotFound(&'static str),
}

impl From<NotFound> for ApiError {
    fn from(error: NotFound) -> Self {
        ApiError::NotFound(error.0)
    }
}

// Every error leaves in the contract's shape.
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, code, message) = match self {
            ApiError::Invalid(m) => (StatusCode::BAD_REQUEST, "INVALID_REQUEST", m),
            ApiError::NotFound(m) => (StatusCode::NOT_FOUND, "NOT_FOUND", m),
        };
        (status, Json(json!({"error": {"code": code, "message": message}}))).into_response()
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PostJson {
    id: u64,
    author_id: u64,
    author_name: String,
    text: String,
    likes: u64,
    created_at: String,
}

impl From<Post> for PostJson {
    fn from(post: Post) -> Self {
        PostJson {
            id: post.id,
            author_id: post.author_id,
            author_name: user_name(post.author_id),
            text: post.text,
            likes: post.likes,
            created_at: format_ms(post.created_at),
        }
    }
}

/// Plain decimal digits only, so "1.5", "-1" and "+1" fail.
fn positive_int(raw: &str, message: &'static str) -> Result<u64, ApiError> {
    if raw.is_empty() || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return Err(ApiError::Invalid(message));
    }
    match raw.parse::<u64>() {
        Ok(value) if value > 0 => Ok(value),
        _ => Err(ApiError::Invalid(message)),
    }
}

/// The body as a JSON object; anything else (bad JSON, arrays) is a 400.
fn object_body(body: &Bytes) -> Result<Map<String, Value>, ApiError> {
    match serde_json::from_slice::<Value>(body) {
        Ok(Value::Object(map)) => Ok(map),
        _ => Err(ApiError::Invalid("body must be a JSON object")),
    }
}

/// JSON integers only: as_u64 is None for 1.5, "5" and negatives.
fn int_field(body: &Map<String, Value>, name: &str, message: &'static str) -> Result<u64, ApiError> {
    match body.get(name).and_then(Value::as_u64) {
        Some(value) if value > 0 => Ok(value),
        _ => Err(ApiError::Invalid(message)),
    }
}

fn text_field(body: &Map<String, Value>) -> Result<String, ApiError> {
    let message = "text must be 1 to 280 characters";
    let text = body.get("text").and_then(Value::as_str).ok_or(ApiError::Invalid(message))?;
    let text = text.trim();
    let length = text.chars().count(); // code points
    if (1..=MAX_TEXT_LENGTH).contains(&length) {
        Ok(text.to_owned())
    } else {
        Err(ApiError::Invalid(message))
    }
}

async fn health() -> Json<Value> {
    Json(json!({"status": "ok", "impl": "rust"}))
}

async fn get_user(State(store): State<Shared>, Path(id): Path<String>) -> Result<Json<Value>, ApiError> {
    let id = positive_int(&id, "id must be a positive integer")?;
    let count = store.read().unwrap().following_count(id)?;
    Ok(Json(json!({"id": id, "name": user_name(id), "followingCount": count})))
}

async fn get_feed(
    State(store): State<Shared>,
    Query(query): Query<HashMap<String, String>>,
) -> Result<Json<Value>, ApiError> {
    let user_id = positive_int(
        query.get("userId").map_or("", String::as_str),
        "userId must be a positive integer",
    )?;
    let limit = match query.get("limit") {
        None => DEFAULT_FEED_LIMIT,
        Some(raw) => {
            let message = "limit must be an integer from 1 to 100";
            let limit = positive_int(raw, message)? as usize;
            if limit > MAX_FEED_LIMIT {
                return Err(ApiError::Invalid(message));
            }
            limit
        }
    };
    let before = match query.get("before") {
        None => 0,
        Some(raw) => positive_int(raw, "before must be a positive integer")?,
    };

    let posts = store.read().unwrap().feed(user_id, limit, before)?;
    let next_before = (posts.len() == limit).then(|| posts[posts.len() - 1].id);
    let posts: Vec<PostJson> = posts.into_iter().map(PostJson::from).collect();
    Ok(Json(json!({"posts": posts, "nextBefore": next_before})))
}

async fn get_post(State(store): State<Shared>, Path(id): Path<String>) -> Result<Json<PostJson>, ApiError> {
    let id = positive_int(&id, "id must be a positive integer")?;
    let post = store.read().unwrap().post(id)?;
    Ok(Json(post.into()))
}

async fn create_post(State(store): State<Shared>, body: Bytes) -> Result<impl IntoResponse, ApiError> {
    let body = object_body(&body)?;
    let author_id = int_field(&body, "authorId", "authorId must be a positive integer")?;
    let text = text_field(&body)?;
    let post = store.write().unwrap().create_post(author_id, text)?;
    Ok((StatusCode::CREATED, Json(PostJson::from(post))))
}

async fn like_post(
    State(store): State<Shared>,
    Path(id): Path<String>,
    body: Bytes,
) -> Result<Json<Value>, ApiError> {
    let post_id = positive_int(&id, "id must be a positive integer")?;
    let user_id = int_field(&object_body(&body)?, "userId", "userId must be a positive integer")?;
    let likes = store.write().unwrap().like(post_id, user_id)?;
    Ok(Json(json!({"postId": post_id, "likes": likes})))
}

fn router(store: Shared) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/users/{id}", get(get_user))
        .route("/feed", get(get_feed))
        .route("/posts", post(create_post))
        .route("/posts/{id}", get(get_post))
        .route("/posts/{id}/likes", post(like_post))
        .layer(DefaultBodyLimit::max(64 * 1024))
        .with_state(store)
}

#[tokio::main]
async fn main() {
    let port = std::env::var("PORT").unwrap_or_else(|_| "8080".into());
    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}"))
        .await
        .expect("bind port");
    println!("feed-rust listening on :{port}");
    let store = Arc::new(RwLock::new(Store::new()));
    axum::serve(listener, router(store)).await.expect("server");
}
