# ADR-003: Error boundary between domain and HTTP

## Status
Accepted

## Context

Domain errors were carrying `httpStatus`, coupling business semantics to the transport protocol.

## Decision

- Remove `httpStatus` from `BaseError` in the domain.
- Keep only `code`, `message`, `description`, `help` in the domain.
- Introduce `application/errors/http-error-mapper.ts` to map domain codes to HTTP statuses.

## Tradeoffs

### Pros
- Better layer separation.
- Reuse of the domain outside HTTP.

### Cons
- Requires maintaining a mapping table in the application layer.
