# Changelog

All notable user-facing changes to **Antigravity Session Analyzer** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Rewrote `README.md` with a copy-pasteable Antigravity agent installation prompt, privacy/safety guarantees, and showcase visuals (`assets/social-preview.png`, `assets/sessions-view.png`, `assets/improvement-view.png`); added `homepage` and `repository` metadata to `plugin.json`.

## [0.1.0-alpha.2] - 2026-12-26

### Fixed
- Suppress pre-fix `verification_gap` (unverified edits, failed verify, cache resets) and `lint_gate` recommendations once addressed by a rule update or `create_checkpoint`, re-surfacing them only if the friction recurs in subsequent sessions.
- Display formatted session dates consistently across the session list, session detail header (with started/updated tooltip), and subagents table; normalize SQLite/Go space-separated microsecond timestamps and filter `0001-01-01` zero-time sentinels so dates render reliably in WebKit and Chromium.
- Fix Context Growth sparkline hover alignment by sizing the SVG responsively to its container width via `ResizeObserver` and mapping pointer coordinates through `getScreenCTM().inverse()`, clearing hover outside the plot bounds.
- Specified `packageManager: "pnpm@12.16.1"` in `package.json`, synced `pnpm-lock.yaml`, and reordered CI to run `pnpm build` before `pnpm test:unit` so the bundled MCP server smoke test runs in GitHub Actions.

## [0.1.0-alpha.1] - 2026-12-25

### Added
- **Read-only core engine:** `node:sqlite` reader (`{ readOnly: true }`) over `~/.gemini/antigravity/conversation_summaries.db`, `conversation_parents`, and FTS5 `conversations_fts`, plus local JSONL transcript parser with exact ground-truth token/cache metrics (no fabricated USD pricing), benign nonzero exit filtering, and secret/path redaction.
- **Sessions view:** Split-pane browser (`recent` / `worst` / `unverified`), title and FTS5 content search, interactive Context Growth chart with hover turn scrubber and cache-reset markers, lazy `transcript_full.jsonl` step expansion, verification legend + detected verify runs, `/learn` session detection, and touched-file preview with **Open in IDE** and OS clipboard fallback.
- **Improvement view:** Rolling window deltas (`7d` / `14d` / `30d`), compact read-only repo posture strip (`AGENTS.md`, `REVIEW.md`, CI, lint/typecheck/test configs), sub-tabbed **What to Fix** / **Failing Tools** / agent-driven **Checkpoints**, automatic suppression of friction already addressed by `/learn` or rule/`AGENTS.md` updates, and **Ask AI** prompts routed through the bundled `session-retro` skill.
- **Packaging & verification:** Bundled stdio MCP server (`dist/server.mjs`), single-file React MCP App (`dist/index.html`), `scripts/install.sh`, `biome` + `tsc` + `vitest` (`fast-check` property laws, MCP smoke test, live read-only acceptance), and GitHub Actions CI.

[Unreleased]: https://github.com/tommulkins/antigravity-plugin-session-analyzer/compare/v0.1.0-alpha.2...HEAD
[0.1.0-alpha.2]: https://github.com/tommulkins/antigravity-plugin-session-analyzer/compare/v0.1.0-alpha.1...v0.1.0-alpha.2
[0.1.0-alpha.1]: https://github.com/tommulkins/antigravity-plugin-session-analyzer/releases/tag/v0.1.0-alpha.1
