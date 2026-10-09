# Non-Functional Requirements (RNF)

## RNF catalog

- RNF01 — Performance
- RNF02 — Scalability
- RNF03 — Execution isolation
- RNF04 — Availability
- RNF05 — Access security
- RNF06 — Data confidentiality
- RNF07 — Usability
- RNF08 — Reliability
- RNF09 — Maintainability
- RNF10 — Portability
- RNF11 — Auditability
- RNF12 — Interface response time
- RNF13 — Compatibility
- RNF14 — Persistence and integrity
- RNF15 — Extensibility

## Initial measurable targets (draft)

- RNF01: start a run within 30s of the request (target goal).
- RNF14: guarantee persistence of dispatch intent via transactional outbox.
- RNF09: keep the `domain` / `application` / `infra` separation and port-based contracts.
- RNF15: keep the domain model decoupled from any specific engine (k6 as an adapter).
