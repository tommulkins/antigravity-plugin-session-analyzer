import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  classifyVerifyCommand,
  isBenignNonzeroExit,
  normalizeShellCommand,
  parseTranscriptContent,
} from "../src/server/transcript-parser.js";

function jsonl(records: readonly Record<string, unknown>[]): string {
  return records.map((r) => JSON.stringify(r)).join("\n");
}

describe("transcript-parser", () => {
  it("tracks tokens, cache hit rate, tool failures, benign exits, and verification status", () => {
    const raw = jsonl([
      {
        type: "USER_INPUT",
        step_index: 0,
        created_at: "2026-12-20T10:00:00Z",
        content: "Fix the parser bug",
      },
      {
        type: "PLANNER_RESPONSE",
        step_index: 1,
        created_at: "2026-12-20T10:00:05Z",
        model: "gemini-3-pro",
        input_tokens: 1000,
        cache_read_tokens: 9000,
        output_tokens: 400,
        thinking: "a".repeat(800),
        tool_calls: [
          { name: "run_command", args: { CommandLine: "rg nonexistent src/" } },
          {
            name: "edit_file",
            args: { Path: "/tmp/repo/src/a.ts", Target: "x", Replacement: "y" },
          },
          { name: "run_command", args: { CommandLine: "pnpm test" } },
        ],
      },
      {
        type: "GENERIC",
        step_index: 2,
        created_at: "2026-12-20T10:00:06Z",
        status: "DONE",
        exit_code: 1,
        content: "",
      },
      {
        type: "GENERIC",
        step_index: 3,
        created_at: "2026-12-20T10:00:07Z",
        status: "DONE",
        content: "Made 1 replacement",
      },
      {
        type: "GENERIC",
        step_index: 4,
        created_at: "2026-12-20T10:00:10Z",
        status: "DONE",
        exit_code: 0,
        content: "12 passed",
      },
    ]);

    const parsed = parseTranscriptContent(raw);
    expect(parsed.inputTokens).toBe(1000);
    expect(parsed.cacheReadTokens).toBe(9000);
    expect(parsed.cacheHitRate).toBeCloseTo(0.9, 5);
    expect(parsed.toolCallCount).toBe(3);
    expect(parsed.failedCallCount).toBe(0);
    expect(parsed.benignNonzeroCount).toBe(1);
    expect(parsed.writeCount).toBe(1);
    expect(parsed.verificationStatus).toBe("verified");
    expect(parsed.unverifiedEditCount).toBe(0);
    expect(parsed.durationSeconds).toBe(10);
  });

  it("marks sessions with writes and no subsequent verify command as unverified", () => {
    const raw = jsonl([
      {
        type: "PLANNER_RESPONSE",
        step_index: 0,
        tool_calls: [{ name: "write_file", args: { Path: "/tmp/repo/src/b.ts" } }],
      },
      { type: "GENERIC", step_index: 1, status: "DONE", content: "Created file" },
    ]);

    const parsed = parseTranscriptContent(raw);
    expect(parsed.writeCount).toBe(1);
    expect(parsed.verificationStatus).toBe("unverified");
    expect(parsed.unverifiedEditCount).toBe(1);
  });

  it("detects model switch, compaction checkpoints, and repeated identical calls (>=3)", () => {
    const raw = jsonl([
      {
        type: "PLANNER_RESPONSE",
        step_index: 0,
        model: "model-a",
        input_tokens: 500,
        cache_read_tokens: 10000,
        tool_calls: [
          { name: "read_file", args: { Path: "rel/path.ts" } },
          { name: "read_file", args: { Path: "rel/path.ts" } },
          { name: "read_file", args: { Path: "rel/path.ts" } },
        ],
      },
      { type: "GENERIC", step_index: 1, status: "ERROR", content: "failed to parse path" },
      { type: "GENERIC", step_index: 2, status: "ERROR", content: "failed to parse path" },
      { type: "GENERIC", step_index: 3, status: "ERROR", content: "failed to parse path" },
      { type: "CHECKPOINT", step_index: 4, content: "compacted" },
      {
        type: "PLANNER_RESPONSE",
        step_index: 5,
        model: "model-b",
        input_tokens: 5000,
        cache_read_tokens: 0,
      },
    ]);

    const parsed = parseTranscriptContent(raw);
    expect(parsed.failedCallCount).toBe(3);
    expect(parsed.repeatedCalls).toHaveLength(1);
    expect(parsed.repeatedCalls[0]?.count).toBe(3);
    expect(parsed.cacheResetEvents.map((e) => e.kind)).toEqual(["compaction", "model_switch"]);
  });

  it("classifies benign nonzero exits and verify commands accurately", () => {
    expect(isBenignNonzeroExit("rg foo src/", 1)).toBe(true);
    expect(isBenignNonzeroExit("gh pr checks 42", 8)).toBe(true);
    expect(isBenignNonzeroExit("pnpm test", 1)).toBe(false);
    expect(classifyVerifyCommand("pnpm lint && pnpm typecheck")).toBe("lint");
    expect(classifyVerifyCommand("vitest run")).toBe("test");
    expect(classifyVerifyCommand("tsc --noEmit")).toBe("typecheck");
    expect(normalizeShellCommand("cd /tmp/repo && ENV=1 pnpm run test")).toBe("pnpm run test");
  });

  it("preserves fullPath for absolute, home-relative, and workspace-relative files while displaying sanitized paths", () => {
    const raw = jsonl([
      {
        type: "PLANNER_RESPONSE",
        step_index: 0,
        tool_calls: [
          { name: "read_file", args: { Path: "~/Projects/demo/src/a.ts" } },
          { name: "edit_file", args: { Path: "src/b.ts" } },
          { name: "read_file", args: { Path: "/tmp/demo/src/c.ts" } },
        ],
      },
      { type: "GENERIC", step_index: 1, status: "DONE", content: "ok" },
      { type: "GENERIC", step_index: 2, status: "DONE", content: "ok" },
      { type: "GENERIC", step_index: 3, status: "DONE", content: "ok" },
    ]);

    const parsed = parseTranscriptContent(raw, { workspacePath: "/tmp/demo" });
    const byPath = new Map(parsed.filesTouched.map((f) => [f.path, f]));
    expect(byPath.get("~/Projects/demo/src/a.ts")?.fullPath).toMatch(
      /^\/.*\/Projects\/demo\/src\/a\.ts$/,
    );
    expect(byPath.get("/tmp/demo/src/b.ts")?.fullPath).toBe("/tmp/demo/src/b.ts");
    expect(byPath.get("/tmp/demo/src/c.ts")?.fullPath).toBe("/tmp/demo/src/c.ts");
  });

  it("does not flip a verified session to unverified when /learn or docs edits happen afterward", () => {
    const raw = jsonl([
      {
        type: "PLANNER_RESPONSE",
        step_index: 0,
        tool_calls: [
          { name: "edit_file", args: { Path: "/tmp/repo/src/app.ts" } },
          { name: "run_command", args: { CommandLine: "pnpm test" } },
        ],
      },
      { type: "GENERIC", step_index: 1, status: "DONE", content: "ok" },
      { type: "GENERIC", step_index: 2, status: "DONE", exit_code: 0, content: "passed" },
      {
        type: "USER_INPUT",
        step_index: 3,
        content: "<USER_REQUEST>\n/learn remember to check types\n</USER_REQUEST>",
      },
      {
        type: "PLANNER_RESPONSE",
        step_index: 4,
        tool_calls: [
          { name: "write_file", args: { Path: "~/.gemini/config/rules/my-rule.md" } },
          { name: "edit_file", args: { Path: "/tmp/repo/AGENTS.md" } },
        ],
      },
      { type: "GENERIC", step_index: 5, status: "DONE", content: "ok" },
      { type: "GENERIC", step_index: 6, status: "DONE", content: "ok" },
    ]);

    const parsed = parseTranscriptContent(raw);
    expect(parsed.verificationStatus).toBe("verified");
    expect(parsed.writeCount).toBe(1);
    expect(parsed.learnedInSession).toBe(true);
    expect(parsed.lastLearnStepIndex).toBe(4);
  });

  it("property law: arbitrary or malformed JSONL never throws and preserves non-negative bounded invariants", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 500 }), (raw) => {
        const parsed = parseTranscriptContent(raw);
        expect(parsed.inputTokens).toBeGreaterThanOrEqual(0);
        expect(parsed.cacheReadTokens).toBeGreaterThanOrEqual(0);
        expect(parsed.outputTokens).toBeGreaterThanOrEqual(0);
        expect(parsed.failedCallCount).toBeLessThanOrEqual(parsed.toolCallCount);
        if (parsed.cacheHitRate !== null) {
          expect(parsed.cacheHitRate).toBeGreaterThanOrEqual(0);
          expect(parsed.cacheHitRate).toBeLessThanOrEqual(1);
        }
      }),
    );
  });
});
