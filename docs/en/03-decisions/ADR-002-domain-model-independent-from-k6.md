# ADR-002: Domain model independent from k6

## Status
Accepted

## Context

The product must allow evolution to other engines without rewriting the application core.

## Decision

Model business concepts (test type, load profile, steps, thresholds) in an agnostic way and delegate engine mapping to the infrastructure adapter.

## Tradeoffs

### Pros
- Portability (RNF10) and extensibility (RNF15).
- A more stable product vocabulary for users.

### Cons
- Need for a translation layer per engine.
- Possible loss of immediate access to engine-specific features in the MVP.
