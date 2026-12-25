# REVIEW.md

## Repo-Specific Failure Modes

- **Path traversal / symlink escape:** Any path read under `~/.gemini/antigravity/` or a workspace root must be resolved with `realpath` and verified to stay inside the allowed root (`src/server/redactor.ts`).
- **Write leakage:** Opening `conversation_summaries.db` without `{ readOnly: true }` or touching user repos breaks the read-only contract.
- **Secret leakage:** Returning raw `transcript_full.jsonl` lines or Ask AI prompts without redaction leaks API keys, bearer tokens, or CSRF headers.
- **Silent benign-exit inflation:** `rg` exit 1 (no matches) and `gh pr checks` exit 8 (pending) are benign; counting them as strict failures corrupts `worst` sorting and friction trends.
- **MCP App CSP / payload caps:** Keep `dist/index.html` single-file with default CSP (`default-src 'none'`), keep tool results well below 1 MiB, and load full step payloads lazily via `get_step_detail`.

## Human Sign-Off Required

- Changes to path confinement, secret redaction patterns, `mcp_config.json`, or `plugin.json` entrypoints.
- Any dependency addition or `pnpm-lock.yaml` update.

## Rules

- Every bug fix or revert adds a permanent regression or `fast-check` property test.
- Every user-facing feature, change, or fix updates `CHANGELOG.md` under `## [Unreleased]`.
- Cap review/fix rounds at 2: re-review only the new diff, flag whole bug classes, and do not repeat resolved findings.
