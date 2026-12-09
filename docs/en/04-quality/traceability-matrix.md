# Traceability Matrix (draft)

| Requirement | Current implementation | Available evidence |
|---|---|---|
| RF02 Test creation | `CreateNewTestCaseUseCase` | Code + PRD |
| RF05 Remote execution (intent) | Outbox + dispatcher worker | ADR-001 + code |
| RF06 Status tracking | `TestRunStatus` and transitions | Domain code |
| RNF14 Persistence/integrity | Transactional outbox | ADR-001 |
| RNF09 Maintainability | Modules per business context with a pure `domain/` core | Folder structure (`backend/app/modules`) |
| RNF15 Extensibility | Engine-agnostic model | ADR-002 + PRD |

> Note: automated tests will still be added once the domain work is complete.
