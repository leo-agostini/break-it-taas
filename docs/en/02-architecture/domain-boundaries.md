# Domain Boundaries

## Boundary decision

The domain must express business semantics (e.g. `NOT_FOUND`, `VALIDATION_ERROR`) without depending on the HTTP protocol.

## How the rule is applied in this project

- `backend/app/modules/shared/domain/errors.ts`: holds the code, message, and descriptive metadata.
- `backend/app/modules/shared/http/error_mapper.ts`: converts a domain error (and framework errors, such as a validation failure or a missing session) into an HTTP status.
- `backend/app/exceptions/handler.ts`: uses the mapper to serialize a standardized error response.

## Benefits

- Keeps the domain reusable outside HTTP.
- Centralizes transport policy in a single place.
- Makes future evolution easier (e.g. gRPC, queues, CLI).
