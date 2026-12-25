#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_DIR="${ANTIGRAVITY_PLUGINS_DIR:-$HOME/.gemini/config/plugins}/session-analyzer"

echo "Building antigravity-plugin-session-analyzer..."
(cd "$REPO_ROOT" && pnpm build)

mkdir -p "$TARGET_DIR/dist" "$TARGET_DIR/assets" "$TARGET_DIR/skills/session-retro"

cp "$REPO_ROOT/plugin.json" "$TARGET_DIR/plugin.json"
cp "$REPO_ROOT/mcp_config.json" "$TARGET_DIR/mcp_config.json"
cp "$REPO_ROOT/assets/logo.svg" "$TARGET_DIR/assets/logo.svg"
cp "$REPO_ROOT/skills/session-retro/SKILL.md" "$TARGET_DIR/skills/session-retro/SKILL.md"
cp "$REPO_ROOT/dist/server.mjs" "$TARGET_DIR/dist/server.mjs"
cp "$REPO_ROOT/dist/index.html" "$TARGET_DIR/dist/index.html"

echo "Installed Session Analyzer plugin to: $TARGET_DIR"
echo "Open Antigravity Customizations to verify it is enabled, or restart the MCP server if updating."
