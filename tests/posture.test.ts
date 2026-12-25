import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { inspectWorkspacePosture } from "../src/server/posture.js";

const dirs: string[] = [];

afterEach(() => {
  while (dirs.length > 0) {
    const d = dirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("workspace posture scanner", () => {
  it("reports missing gates on a bare Node repo and clears them when present", () => {
    const dir = mkdtempSync(join(tmpdir(), "sa-posture-"));
    dirs.push(dir);
    writeFileSync(join(dir, "package.json"), "{}");

    const bare = inspectWorkspacePosture(dir);
    expect(bare.exists).toBe(true);
    expect(bare.detectedStacks).toContain("node/ts");
    expect(bare.hasAgentsMd).toBe(false);
    expect(bare.hasLinterConfig).toBe(false);
    expect(bare.missingGates.length).toBeGreaterThanOrEqual(4);

    writeFileSync(join(dir, "AGENTS.md"), "# Agents");
    writeFileSync(join(dir, "REVIEW.md"), "# Review");
    writeFileSync(join(dir, "biome.json"), "{}");
    writeFileSync(join(dir, "tsconfig.json"), "{}");
    writeFileSync(join(dir, "vitest.config.ts"), "");
    mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
    writeFileSync(join(dir, ".github", "workflows", "ci.yml"), "name: CI");

    const full = inspectWorkspacePosture(dir);
    expect(full.missingGates).toEqual([]);
  });
});
