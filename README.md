# Antigravity Session Analyzer

Read-only Antigravity MCP App plugin for per-session forensics and perpetual improvement of Antigravity rules, project `AGENTS.md`/`REVIEW.md`, linting, and verification of work.

## What It Provides

- **Native Antigravity UI (`global` left sidebar + `aux_pane` side pane)** — single-file HTML bundle (`@modelcontextprotocol/ext-apps`) synced with host light/dark theme variables and strict default CSP (`default-src 'none'`).
- **Sessions tab** — browse sessions sorted by `recent`, `worst` (most strict failures), or `unverified` (edits without passing verification); filter by workspace or Desktop/CLI; search by title/ID or FTS5 `content` with snippets; inspect exact ground-truth tokens, cache hit % (with peer medians), tool breakdowns, lazy-expanded failed calls from `transcript_full.jsonl` (ANSI-stripped & secret-redacted), repeated calls (≥3×), cache-reset/compaction events, context-growth sparkline, files touched (with side-pane file preview), and parent/subagent lineage.
- **Improvement tab** — rolling window deltas (`7d`/`14d`/`30d` vs. prior window), named **Checkpoints** stored in `${PLUGIN_DATA}/index.sqlite` for exact before/after comparisons, read-only workspace posture checks (`AGENTS.md`, `REVIEW.md`, CI, lint/typecheck/test configs), and deterministic recommendation cards categorized into **Antigravity Rule**, **Project Rule**, **Lint Gate**, and **Verification Gap**.
- **Ask AI + bundled `session-retro` skill** — one-click secret-redacted forensic prompts (Copy Prompt or Start Analysis Chat) routed through `skills/session-retro/SKILL.md`.

## Install

```bash
pnpm install
./scripts/install.sh
```

This builds `dist/server.mjs` and `dist/index.html` and copies the self-contained plugin into `~/.gemini/config/plugins/session-analyzer/`.

## Verify

```bash
pnpm lint         # biome check .
pnpm typecheck    # tsc --noEmit
pnpm test         # unit + fast-check property laws + MCP smoke + live read-only acceptance
pnpm build        # dist/server.mjs + single-file dist/index.html
```
