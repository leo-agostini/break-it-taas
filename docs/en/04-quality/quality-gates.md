# Quality Gates (current)

## Local repository (Husky)

- `pre-commit`
  - `npm run lint`
  - `npm run typecheck`
- `commit-msg`
  - `commitlint`

## CI (GitHub Actions)

Workflow: `.github/workflows/ci.yml`

Jobs:

1. `lint-and-typecheck`
   - Node 24 (`.nvmrc`)
   - install dependencies (`npm ci`)
   - lint
   - typecheck
   - build
2. `commitlint`
   - validates commit messages in the PR range

## Important note

At this point, the automated test gate is not enabled in CI, by the author's decision, because the domain modeling stage is still evolving. Locally, `npm --workspace backend run test` runs the `unit` suite (no database) and the `functional` suite (Compose Postgres, `app_test` database).
