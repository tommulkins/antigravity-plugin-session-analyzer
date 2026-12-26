# AGENTS.md

## Hard Boundaries

- **Read-only on Antigravity & workspace repos:** Open `conversation_summaries.db` with `{ readOnly: true }`. Never write to `~/.gemini/antigravity/` or any user workspace directory. Only `${PLUGIN_DATA}/index.sqlite` is writable.
- **No fabricated pricing:** Never add estimated USD pricing tables or dollar metrics; report exact ground-truth token, cache, friction, and verification metrics only.
- **No unmasked secrets:** Every step detail and Ask AI prompt must pass through `src/server/redactor.ts` before leaving the server.
- **Supply-chain gates before any package install:** Run `pkg-age-gate pnpm add ...` followed by `sfw pnpm add ...` (and `osv-gate .` when installed). Commit `pnpm-lock.yaml` with every `package.json` change.

## Verification Commands

Run before every commit:

```bash
pnpm lint         # biome check .
pnpm typecheck    # tsc --noEmit
pnpm test         # vitest run (unit + fast-check property laws + live acceptance)
pnpm build        # dist/server.mjs + single-file dist/index.html
```

Or run everything together:

```bash
pnpm verify
```

## Git, PR & Review Workflow

- **Never push directly to `main`.** Every change starts from a GitHub issue and a dedicated branch created off `main` (e.g., `feat/issue-<N>-<slug>`, `fix/issue-<N>-<slug>`, `docs/issue-<N>-<slug>`).
- **Verify and review locally first:** Before opening a PR, run `pnpm verify` (lint, typecheck, build, and tests) and complete a local code review on the diff.
- **Open a PR linked to the issue** (e.g., `Closes #<N>`). Wait for GitHub CI checks and approval from a connected GitHub reviewer (e.g., CodeRabbit or a human reviewer) before merging to `main`.
- **Cut releases from `main` after merge:** Only tag `vX.Y.Z` and publish a GitHub release once the release PR has been approved and merged to `main`.

## Changelog & Release Hygiene

- For every user-facing feature, behavior change, or bug fix, add a concise bullet under `## [Unreleased]` (`Added`, `Changed`, `Fixed`, or `Removed`) in `CHANGELOG.md` before committing.
- Skip `CHANGELOG.md` entries for purely internal refactors or typo-only edits that have no user-visible effect.
- When cutting a release (`vX.Y.Z`), move `## [Unreleased]` items under `## [X.Y.Z] - YYYY-MM-DD`, update the comparison links at the bottom of `CHANGELOG.md`, and bump `"version"` in both `package.json` and `plugin.json` in the release PR before tagging `main`.
