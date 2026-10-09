# Domain Boundaries

## Boundary decision

The domain must express business semantics (e.g. `NOT_FOUND`, `VALIDATION_ERROR`) without depending on the HTTP protocol.

## How the rule is applied in this project

- `domain/errors/*`: holds the code, message, and descriptive metadata.
- `application/errors/http-error-mapper.ts`: converts a domain error into an HTTP status.
- `index.ts`: uses the mapper to serialize a standardized error response.

## Benefits

- Keeps the domain reusable outside HTTP.
- Centralizes transport policy in a single place.
- Makes future evolution easier (e.g. gRPC, queues, CLI).
