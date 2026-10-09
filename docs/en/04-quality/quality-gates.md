# Quality Gates (current)

## Local repository (Husky)

- `pre-commit`
  - `bun run lint`
  - `bun run typecheck`
- `commit-msg`
  - `commitlint`

## CI (GitHub Actions)

Workflow: `.github/workflows/ci.yml`

Jobs:

1. `lint-and-typecheck`
   - install dependencies
   - lint
   - typecheck
   - build
2. `commitlint`
   - validates commit messages in the PR range

## Important note

At this point, the automated test gate is not enabled, by the author's decision, because the domain modeling stage is still evolving.
