import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { WorkspacePosture } from "../shared/types.js";
import { resolveConfinedPath } from "./redactor.js";

function hasAny(root: string, candidates: readonly string[]): boolean {
  for (const rel of candidates) {
    const full = resolveConfinedPath(root, join(root, rel));
    if (full && existsSync(full)) return true;
  }
  return false;
}

function hasWorkflowFiles(root: string): boolean {
  const wfDir = resolveConfinedPath(root, join(root, ".github", "workflows"));
  if (!wfDir) return false;
  try {
    const st = statSync(wfDir);
    if (!st.isDirectory()) return false;
    return readdirSync(wfDir).some((f) => f.endsWith(".yml") || f.endsWith(".yaml"));
  } catch {
    return false;
  }
}

export function inspectWorkspacePosture(workspacePath: string): WorkspacePosture {
  if (!workspacePath || !existsSync(workspacePath)) {
    return {
      workspacePath,
      exists: false,
      hasAgentsMd: false,
      hasReviewMd: false,
      hasCiWorkflows: false,
      hasLinterConfig: false,
      hasTypecheckConfig: false,
      hasTestConfig: false,
      detectedStacks: [],
      missingGates: [],
    };
  }

  let isDir = false;
  try {
    isDir = statSync(workspacePath).isDirectory();
  } catch {
    isDir = false;
  }

  if (!isDir) {
    return {
      workspacePath,
      exists: false,
      hasAgentsMd: false,
      hasReviewMd: false,
      hasCiWorkflows: false,
      hasLinterConfig: false,
      hasTypecheckConfig: false,
      hasTestConfig: false,
      detectedStacks: [],
      missingGates: [],
    };
  }

  const detectedStacks: string[] = [];
  if (hasAny(workspacePath, ["package.json"])) detectedStacks.push("node/ts");
  if (hasAny(workspacePath, ["pyproject.toml", "setup.py", "requirements.txt", "ruff.toml"])) {
    detectedStacks.push("python");
  }
  if (hasAny(workspacePath, ["Cargo.toml"])) detectedStacks.push("rust");
  if (hasAny(workspacePath, ["go.mod"])) detectedStacks.push("go");

  const hasAgentsMd = hasAny(workspacePath, ["AGENTS.md", "CLAUDE.md", ".agents/AGENTS.md"]);
  const hasReviewMd = hasAny(workspacePath, ["REVIEW.md", ".github/REVIEW.md"]);
  const hasCiWorkflows = hasWorkflowFiles(workspacePath);

  const hasLinterConfig = hasAny(workspacePath, [
    "biome.json",
    "biome.jsonc",
    "eslint.config.js",
    "eslint.config.mjs",
    "eslint.config.ts",
    ".eslintrc.json",
    ".eslintrc.js",
    "ruff.toml",
    ".ruff.toml",
    "oxlint.json",
    ".prettierrc.json",
    "rustfmt.toml",
  ]);

  const hasTypecheckConfig = hasAny(workspacePath, [
    "tsconfig.json",
    "pyrightconfig.json",
    "mypy.ini",
    "ty.toml",
    "Cargo.toml",
    "go.mod",
  ]);

  const hasTestConfig = hasAny(workspacePath, [
    "vitest.config.ts",
    "vitest.config.js",
    "vitest.config.mts",
    "jest.config.ts",
    "jest.config.js",
    "pytest.ini",
    "tests",
    "test",
    "__tests__",
  ]);

  const missingGates: string[] = [];
  if (!hasAgentsMd) missingGates.push("AGENTS.md (exact verify commands & boundaries)");
  if (!hasReviewMd) missingGates.push("REVIEW.md (repo failure modes & review rubric)");
  if (!hasCiWorkflows) missingGates.push(".github/workflows CI gate");
  if (detectedStacks.length > 0 && !hasLinterConfig)
    missingGates.push("Linter config (biome/ruff/eslint)");
  if (detectedStacks.length > 0 && !hasTestConfig) missingGates.push("Automated test suite");

  return {
    workspacePath,
    exists: true,
    hasAgentsMd,
    hasReviewMd,
    hasCiWorkflows,
    hasLinterConfig,
    hasTypecheckConfig,
    hasTestConfig,
    detectedStacks,
    missingGates,
  };
}
