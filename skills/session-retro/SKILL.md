---
name: session-retro
description: Structured perpetual-improvement retro workflow for turning Antigravity Session Analyzer findings (tool friction, repeated calls, unverified edits, cache resets, missing lint/CI gates) into concrete, minimal changes to Antigravity rules, project AGENTS.md/REVIEW.md, linters, and verification tests.
---

# Session Retro — Perpetual Improvement Loop

Convert observed session friction into **one or two high-leverage standing changes** so future sessions do not repeat the same waste.

## Workflow

1. **Group by root cause, not per-retry.**
   A repeated `(tool + args)` call or cluster of missing-file reads is one root cause. Never propose five overlapping rules for one mistake.

2. **Route each finding to the narrowest permanent home:**
   - **Antigravity tool hygiene** (`~/.gemini/config/rules/`): tool-parameter mistakes, `read_file` relative paths/line ranges, `edit_file` batch overlaps, recurring MCP tool argument quirks.
   - **Project rules** (`AGENTS.md` / `REVIEW.md` in the target repo): exact lint/typecheck/test commands, canonical file paths, repo-specific failure modes, hard boundaries. Keep `AGENTS.md` to exact commands and boundaries; keep `REVIEW.md` to 15–25 lines.
   - **Lint & static gates** (`biome.json`, `ruff.toml`, `eslint.config.*`, `tsconfig.json`, `.github/workflows/ci.yml`): deterministic checks that catch a class of errors automatically instead of relying on agent memory.
   - **Verification of work** (unit / `fast-check` / `hypothesis` regression or law tests): when edits went unverified or a bug recurred, add a permanent test or require an explicit verify step before concluding.

3. **Inspect before drafting.**
   Read the target rule, `AGENTS.md`, `REVIEW.md`, or config file first so your edit fits existing conventions and does not duplicate an existing line.

4. **Draft the minimal diff and confirm.**
   Show the exact proposed change (ideally 2–10 lines) and the verification command that proves it works. Wait for user confirmation before modifying files outside the current task.

5. **Record the Checkpoint automatically.**
   Right after the user confirms and you apply the standing change, call the `create_checkpoint` tool on the `session-analyzer` MCP server with a concise `label` (e.g., `"Tightened edit_file rule"` or `"Wired biome + CI gate"`), matching `category` (`antigravity_rule`, `project_rule`, `lint_gate`, or `verification_gap`), and `workspace` (the repo name, or `null` for global rules). Session Analyzer will automatically compute before/after friction deltas on future sessions.
