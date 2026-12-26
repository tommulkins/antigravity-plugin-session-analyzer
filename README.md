<p align="center">
  <img src="assets/social-preview.png" alt="Antigravity Session Analyzer — Local-first session forensics & perpetual improvement for AI coding agents" width="100%" />
</p>

<h1 align="center">Antigravity Session Analyzer</h1>

<p align="center">
  <strong>Turn every Antigravity session into compounding engineering leverage — 100% local, read-only, and grounded in exact telemetry.</strong>
</p>

<p align="center">
  <a href="https://github.com/tommulkins/antigravity-plugin-session-analyzer/actions/workflows/ci.yml">
    <img src="https://github.com/tommulkins/antigravity-plugin-session-analyzer/actions/workflows/ci.yml/badge.svg" alt="CI" />
  </a>
  <a href="https://github.com/tommulkins/antigravity-plugin-session-analyzer/releases">
    <img src="https://img.shields.io/github/v/release/tommulkins/antigravity-plugin-session-analyzer?include_prereleases&color=38bdf8" alt="Release" />
  </a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.5-4ade80" alt="Node >= 22.5" />
  <img src="https://img.shields.io/badge/privacy-100%25%20local%20%26%20read--only-fbbf24" alt="100% Local & Read-Only" />
</p>

---

AI coding agents repeat the same quiet failures across sessions: bad `read_file` paths, `edit_file` target mismatches, unverified code edits, prompt-cache resets, and missing repo gates. **Antigravity Session Analyzer** is a native Antigravity MCP App plugin that inspects your local session logs and turns recurring friction into concrete, minimal fixes to your Antigravity rules, project `AGENTS.md` / `REVIEW.md`, linters, and tests — then tracks **before/after deltas** automatically.

## ⚡ Quick Install (Copy & Paste into Antigravity)

Copy this prompt and paste it into any Antigravity conversation — your agent will clone, build, install, and point you right to the plugin toggle:

```text
Install the Antigravity Session Analyzer plugin from https://github.com/tommulkins/antigravity-plugin-session-analyzer:
1. Clone the repository into a local folder (e.g. ~/Projects/antigravity-plugin-session-analyzer) or pull latest if it already exists.
2. Run `pnpm install` and `./scripts/install.sh` to build and install the plugin into `~/.gemini/config/plugins/session-analyzer`.
3. Give me the link to open Session Analyzer in Customizations/Plugins so I can verify it is enabled, and open the Session Analyzer dashboard.
```

<details>
<summary><strong>Manual CLI install</strong> (Node ≥ 22.5 &amp; pnpm)</summary>

```bash
git clone https://github.com/tommulkins/antigravity-plugin-session-analyzer.git
cd antigravity-plugin-session-analyzer
pnpm install
./scripts/install.sh
```

Then open **Antigravity → Customizations / Plugins**, verify **Session Analyzer** is enabled, and open it from the sidebar.

</details>

---

## 🔍 Sessions View — Forensics Without Guesswork

<p align="center">
  <img src="assets/sessions-view.png" alt="Sessions view showing dated session list, KPI cards, interactive Context Growth sparkline, and tool breakdown" width="100%" />
</p>

- **Sort & filter what matters:** Browse sessions by `recent`, `worst` (most real tool failures, filtering benign nonzero exits like `rg` no-match), or `unverified` (file edits without a passing test/lint/typecheck/build run). Filter by workspace or Desktop/CLI, and run full-text FTS5 content search with snippets.
- **Exact ground-truth telemetry:** Inspect logged input, cache-read, and output tokens, cache hit rate against your own peer median, duration, step counts, and parent/subagent lineage — **zero fabricated USD pricing tables**.
- **Interactive Context Growth chart:** Hover turn-by-turn across the responsive sparkline to inspect context jumps, reasoning estimates, active tools, and prompt cache-reset / compaction markers.
- **Deep failure inspection:** Click any failed tool call to lazily load its untruncated arguments, error, and ANSI-stripped output tail from `transcript_full.jsonl` — automatically secret-redacted.

---

## 📈 Improvement View — The Perpetual Improvement Loop

<p align="center">
  <img src="assets/improvement-view.png" alt="Improvement view showing rolling window deltas, repo posture strip, What to Fix recommendations, and Ask AI retro triggers" width="100%" />
</p>

1. **Measure rolling deltas:** Compare `7d`, `14d`, or `30d` windows against the prior period for Tool Failure Rate, Cache Hit Rate, Verified Edits, and Cache Resets.
2. **Audit repo posture:** Instantly see whether the active workspace has `AGENTS.md`, `REVIEW.md`, CI workflows, linter, typecheck, and test configs.
3. **Fix root causes with one click (`Ask AI`):** Every recommendation card routes through the bundled `session-retro` skill to draft a minimal diff for the narrowest permanent home:
   - **Antigravity Rule** (`~/.gemini/config/rules/`)
   - **Project Rule** (`AGENTS.md` / `REVIEW.md`)
   - **Lint Gate** (`biome.json`, `ruff.toml`, `eslint.config.*`, `tsconfig.json`)
   - **Verification Gap** (scoped verify rules & regression tests)
4. **Track proof with automatic Checkpoints:** Once you apply a fix, the agent calls `create_checkpoint` on `session-analyzer`. Pre-fix findings clear automatically (re-surfacing only if they recur), and the **Checkpoints** tab tracks exact before/after metrics.

---

## 🔒 Privacy & Safety by Design

- **100% Local, Zero Cloud Telemetry:** Everything runs locally over stdio MCP inside Antigravity. No data ever leaves your machine.
- **Strictly Read-Only on Antigravity & Workspaces:** Opens `~/.gemini/antigravity/conversation_summaries.db` with `{ readOnly: true }`. Never modifies `~/.gemini/antigravity/` or your repositories. Only `${PLUGIN_DATA}/index.sqlite` (local stats cache & checkpoints) is writable.
- **Automatic Secret Redaction:** Every step detail, file preview, and `Ask AI` prompt passes through [`src/server/redactor.ts`](src/server/redactor.ts) before leaving the server.
- **Hardened Native UI:** Single-file React bundle (`@modelcontextprotocol/ext-apps`) synced with Antigravity's light/dark theme variables under strict default CSP (`default-src 'none'`).

---

## 🛠️ Development & Verification

```bash
pnpm install      # install dependencies
pnpm verify       # runs lint, typecheck, build, and all tests
./scripts/install.sh  # build & install into ~/.gemini/config/plugins/session-analyzer
```

Individual checks:

```bash
pnpm lint         # biome check .
pnpm typecheck    # tsc --noEmit
pnpm test         # vitest run (unit + fast-check property laws + MCP smoke + live read-only acceptance)
pnpm build        # dist/server.mjs + single-file dist/index.html
```

See [AGENTS.md](AGENTS.md) for the issue → branch → local verify → PR → review workflow, [REVIEW.md](REVIEW.md) for review standards, and [CHANGELOG.md](CHANGELOG.md) for release history.
