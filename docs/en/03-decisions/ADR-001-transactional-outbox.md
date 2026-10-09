# ADR-001: Transactional Outbox for TestRun dispatch

## Status
Accepted

## Context

When creating a `TestRun`, there was a risk of inconsistency between database persistence and queue publication.

## Decision

Use the Transactional Outbox pattern: persist the `TestRun` and the `OutboxEvent` in the same transaction; an asynchronous worker publishes and marks the status.

## Tradeoffs

### Pros
- Increases reliability against partial failures.
- Allows controlled retries and auditability (`PENDING`, `PUBLISHED`, `FAILED`).

### Cons
- More operational components (worker + outbox table + retry policies).
- Eventual delivery, not immediate.

## References

- Martin Fowler — Transactional Outbox
- microservices.io — Transactional Outbox
