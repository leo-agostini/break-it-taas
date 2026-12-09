"""Feed API, Python implementation (FastAPI). Contract: ../../SPEC.md."""

from datetime import UTC, datetime
from typing import Annotated

from fastapi import FastAPI, Path, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictStr, field_validator
from starlette.exceptions import HTTPException as StarletteHTTPException

from .store import NotFound, Post, Store, user_name

MAX_TEXT_LENGTH = 280

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
store = Store()

PositiveId = Annotated[int, Field(gt=0, strict=True)]


class CreatePost(BaseModel):
    # Strict: "500" and 1.5 are not integers, 42 is not a string.
    model_config = ConfigDict(strict=True)

    authorId: PositiveId
    text: StrictStr

    @field_validator("text")
    @classmethod
    def trimmed_length(cls, value: str) -> str:
        text = value.strip()
        if not 1 <= len(text) <= MAX_TEXT_LENGTH:  # len() counts code points
            raise ValueError("text must be 1 to 280 characters")
        return text


class Like(BaseModel):
    model_config = ConfigDict(strict=True)

    userId: PositiveId


def error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status, content={"error": {"code": code, "message": message}}
    )


# Every error leaves in the contract's shape, never FastAPI's 422 body.
@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, exc: RequestValidationError):
    first = exc.errors()[0] if exc.errors() else {}
    location = ".".join(str(part) for part in first.get("loc", ()))
    return error(400, "INVALID_REQUEST", f"{location}: {first.get('msg', 'invalid')}")


@app.exception_handler(NotFound)
async def not_found(_request: Request, exc: NotFound):
    return error(404, "NOT_FOUND", str(exc))


@app.exception_handler(StarletteHTTPException)
async def http_error(_request: Request, exc: StarletteHTTPException):
    if exc.status_code == 404:
        return error(404, "NOT_FOUND", "route not found")
    return error(400, "INVALID_REQUEST", str(exc.detail))


def format_ms(ms: int) -> str:
    moment = datetime.fromtimestamp(ms // 1000, tz=UTC)
    return f"{moment:%Y-%m-%dT%H:%M:%S}.{ms % 1000:03d}Z"


def to_json(post: Post) -> dict:
    return {
        "id": post.id,
        "authorId": post.author_id,
        "authorName": user_name(post.author_id),
        "text": post.text,
        "likes": post.likes,
        "createdAt": format_ms(post.created_at),
    }


@app.get("/health")
async def health():
    return {"status": "ok", "impl": "python"}


@app.get("/users/{user_id}")
async def get_user(user_id: Annotated[int, Path(gt=0)]):
    return {
        "id": user_id,
        "name": user_name(user_id),
        "followingCount": store.following_count(user_id),
    }


@app.get("/feed")
async def get_feed(
    userId: Annotated[int, Query(gt=0)],
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    before: Annotated[int | None, Query(gt=0)] = None,
):
    posts = store.feed(userId, limit, before or 0)
    return {
        "posts": [to_json(post) for post in posts],
        "nextBefore": posts[-1].id if len(posts) == limit else None,
    }


@app.get("/posts/{post_id}")
async def get_post(post_id: Annotated[int, Path(gt=0)]):
    return to_json(store.post(post_id))


@app.post("/posts", status_code=201)
async def create_post(body: CreatePost):
    return to_json(store.create_post(body.authorId, body.text))


@app.post("/posts/{post_id}/likes")
async def like_post(post_id: Annotated[int, Path(gt=0)], body: Like):
    return {"postId": post_id, "likes": store.like(post_id, body.userId)}
