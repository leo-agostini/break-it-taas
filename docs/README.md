# Documentation

Pick a language. Both trees hold the same 23 documents at the same paths.

- **Português (canônico)** — [`pt-BR/README.md`](pt-BR/README.md)
- **English** — [`en/README.md`](en/README.md)

Language-neutral material sits outside both trees:

- [`assets/`](assets/) — shared diagrams and images.

## Contributing to the docs

**pt-BR is the source of truth.** Write or edit the Portuguese document first,
then update its English counterpart in the same pull request. `pt-BR/` and `en/`
must always hold the same set of paths (a mismatch means a translation is missing).

When translating:

- Translate prose and table *cells*.
- Never translate code blocks, shell commands, file paths, env var names,
  RF/RNF identifiers, status values (`PENDING`, `SUCCEEDED`, …), or ADR filenames.
- Keep the two files line-for-line aligned where possible; it makes drift
  obvious in review.

Each English file carries a `<!-- source: … @ <sha> -->` marker naming the
Portuguese document it was translated from and the commit it was current at.
Bump the sha when you re-sync a translation.
