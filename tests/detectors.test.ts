import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { detectRecommendations } from "../src/server/detectors.js";
import { parseTranscriptContent } from "../src/server/transcript-parser.js";

function jsonl(records: readonly Record<string, unknown>[]): string {
  return records.map((r) => JSON.stringify(r)).join("\n");
}

describe("detectors", () => {
  it("maps recurring friction to all four perpetual-improvement targets", () => {
    const raw = jsonl([
      {
        type: "PLANNER_RESPONSE",
        step_index: 0,
        tool_calls: [
          { name: "read_file", args: { Path: "relative/a.ts" } },
          { name: "read_file", args: { Path: "relative/b.ts" } },
          { name: "edit_file", args: { Path: "/tmp/x.ts", Target: "a", Replacement: "b" } },
          { name: "run_command", args: { CommandLine: "pnpm lint" } },
          { name: "run_command", args: { CommandLine: "pnpm lint" } },
        ],
      },
      { type: "GENERIC", step_index: 1, status: "ERROR", content: "failed to parse path" },
      { type: "GENERIC", step_index: 2, status: "ERROR", content: "failed to parse path" },
      { type: "GENERIC", step_index: 3, status: "DONE", content: "Edited" },
      { type: "GENERIC", step_index: 4, status: "DONE", exit_code: 1, content: "lint err" },
      { type: "GENERIC", step_index: 5, status: "DONE", exit_code: 1, content: "lint err" },
    ]);

    const parsed = parseTranscriptContent(raw);
    const cards = detectRecommendations(
      [{ conversationId: "c1", title: "Session 1", workspaceLabel: "demo", parsed }],
      {
        workspacePath: "/tmp/demo",
        exists: true,
        hasAgentsMd: false,
        hasReviewMd: false,
        hasCiWorkflows: false,
        hasLinterConfig: false,
        hasTypecheckConfig: true,
        hasTestConfig: true,
        detectedStacks: ["node/ts"],
        missingGates: ["AGENTS.md"],
      },
    );

    const targets = new Set(cards.map((c) => c.target));
    expect(targets.has("antigravity_rule")).toBe(true);
    expect(targets.has("project_rule")).toBe(true);
    expect(targets.has("lint_gate")).toBe(true);
    expect(targets.has("verification_gap")).toBe(true);
  });

  it("ignores passing repeated calls but flags failing repeated tool-call loops with evidence", () => {
    const passingRaw = jsonl([
      {
        type: "PLANNER_RESPONSE",
        step_index: 0,
        tool_calls: [
          { name: "run_command", args: { CommandLine: "pnpm test" } },
          { name: "run_command", args: { CommandLine: "pnpm test" } },
          { name: "run_command", args: { CommandLine: "pnpm test" } },
          { name: "run_command", args: { CommandLine: "pnpm test" } },
        ],
      },
      { type: "GENERIC", step_index: 1, status: "DONE", exit_code: 0, content: "ok" },
      { type: "GENERIC", step_index: 2, status: "DONE", exit_code: 0, content: "ok" },
      { type: "GENERIC", step_index: 3, status: "DONE", exit_code: 0, content: "ok" },
      { type: "GENERIC", step_index: 4, status: "DONE", exit_code: 0, content: "ok" },
    ]);
    const passingCards = detectRecommendations(
      [
        {
          conversationId: "c-pass",
          title: "Passing",
          workspaceLabel: "w",
          parsed: parseTranscriptContent(passingRaw),
        },
      ],
      null,
    );
    expect(passingCards.some((c) => c.id === "ag-repeat-loops")).toBe(false);

    const failingRaw = jsonl([
      {
        type: "PLANNER_RESPONSE",
        step_index: 0,
        tool_calls: [
          { name: "read_file", args: { Path: "missing.ts" } },
          { name: "read_file", args: { Path: "missing.ts" } },
          { name: "read_file", args: { Path: "missing.ts" } },
        ],
      },
      { type: "GENERIC", step_index: 1, status: "ERROR", content: "ENOENT" },
      { type: "GENERIC", step_index: 2, status: "ERROR", content: "ENOENT" },
      { type: "GENERIC", step_index: 3, status: "ERROR", content: "ENOENT" },
    ]);
    const failingCards = detectRecommendations(
      [
        {
          conversationId: "c-fail",
          title: "Failing",
          workspaceLabel: "w",
          parsed: parseTranscriptContent(failingRaw),
        },
      ],
      null,
    );
    const loopCard = failingCards.find((c) => c.id === "ag-repeat-loops");
    expect(loopCard).toBeDefined();
    expect(loopCard?.evidence.length).toBeGreaterThan(0);
    expect(loopCard?.suggestedFile).toBe("~/.gemini/config/rules/");
  });

  it("suppresses friction addressed by /learn within a session or before a cross-session learn cutoff", () => {
    const withinSessionRaw = jsonl([
      {
        type: "PLANNER_RESPONSE",
        step_index: 0,
        tool_calls: [
          { name: "read_file", args: { Path: "rel/a.ts" } },
          { name: "read_file", args: { Path: "rel/b.ts" } },
        ],
      },
      { type: "GENERIC", step_index: 1, status: "ERROR", content: "failed to parse path" },
      { type: "GENERIC", step_index: 2, status: "ERROR", content: "failed to parse path" },
      { type: "USER_INPUT", step_index: 3, content: "/learn always pass absolute paths" },
      {
        type: "PLANNER_RESPONSE",
        step_index: 4,
        tool_calls: [{ name: "edit_file", args: { Path: "~/.gemini/config/rules/hygiene.md" } }],
      },
      { type: "GENERIC", step_index: 5, status: "DONE", content: "ok" },
    ]);

    const withinCards = detectRecommendations(
      [
        {
          conversationId: "c-learned",
          title: "Learned in session",
          workspaceLabel: "w",
          parsed: parseTranscriptContent(withinSessionRaw),
        },
      ],
      null,
    );
    expect(withinCards.some((c) => c.id === "ag-read-hygiene")).toBe(false);

    // Older session before cutoff is suppressed, newer session after cutoff still triggers.
    const oldFailRaw = jsonl([
      {
        type: "PLANNER_RESPONSE",
        step_index: 0,
        tool_calls: [
          { name: "read_file", args: { Path: "rel/a.ts" } },
          { name: "read_file", args: { Path: "rel/b.ts" } },
        ],
      },
      { type: "GENERIC", step_index: 1, status: "ERROR", content: "failed to parse path" },
      { type: "GENERIC", step_index: 2, status: "ERROR", content: "failed to parse path" },
    ]);
    const cutoffMs = Date.parse("2026-12-24T12:00:00Z");
    const suppressedCards = detectRecommendations(
      [
        {
          conversationId: "c-old",
          title: "Old session",
          workspaceLabel: "w",
          lastModifiedTime: "2026-12-23T12:00:00Z",
          parsed: parseTranscriptContent(oldFailRaw),
        },
      ],
      null,
      { globalMs: cutoffMs, projectMs: null },
    );
    expect(suppressedCards.some((c) => c.id === "ag-read-hygiene")).toBe(false);

    const postCutoffCards = detectRecommendations(
      [
        {
          conversationId: "c-new",
          title: "New session after learn",
          workspaceLabel: "w",
          lastModifiedTime: "2026-12-25T12:00:00Z",
          parsed: parseTranscriptContent(oldFailRaw),
        },
      ],
      null,
      { globalMs: cutoffMs, projectMs: null },
    );
    expect(postCutoffCards.some((c) => c.id === "ag-read-hygiene")).toBe(true);
  });

  it("suppresses pre-checkpoint verification, cache-reset, and lint-gate findings until they recur", () => {
    const raw = jsonl([
      {
        type: "PLANNER_RESPONSE",
        step_index: 0,
        model: "gemini-4-neon-high",
        input_tokens: 1000,
        cache_read_tokens: 20_000,
        tool_calls: [
          { name: "write_file", args: { Path: "/tmp/app.ts" } },
          { name: "run_command", args: { CommandLine: "pnpm lint" } },
          { name: "run_command", args: { CommandLine: "pnpm lint" } },
        ],
      },
      { type: "GENERIC", step_index: 1, status: "DONE", content: "ok" },
      { type: "GENERIC", step_index: 2, status: "DONE", exit_code: 1, content: "lint err" },
      { type: "GENERIC", step_index: 3, status: "DONE", exit_code: 1, content: "lint err" },
      {
        type: "PLANNER_RESPONSE",
        step_index: 4,
        model: "gemini-4-neon-medium",
        input_tokens: 21_000,
        cache_read_tokens: 0,
      },
      { type: "CHECKPOINT", step_index: 5 },
    ]);

    const parsed = parseTranscriptContent(raw);
    const cutoffMs = Date.parse("2026-12-26T15:00:00Z");

    // Pre-checkpoint session should be suppressed for verification_gap and lint_gate.
    const suppressed = detectRecommendations(
      [
        {
          conversationId: "c-before",
          title: "Before fix",
          workspaceLabel: "w",
          lastModifiedTime: "2026-12-26T14:00:00Z",
          parsed,
        },
      ],
      null,
      {
        globalMs: null,
        projectMs: null,
        lintGateMs: cutoffMs,
        verificationMs: cutoffMs,
      },
    );
    expect(suppressed.some((c) => c.id === "verify-ended-failing")).toBe(false);
    expect(suppressed.some((c) => c.id === "verify-cache-resets")).toBe(false);
    expect(suppressed.some((c) => c.id === "lint-recurring-failures")).toBe(false);

    // Post-checkpoint session with the same friction must reappear.
    const recurred = detectRecommendations(
      [
        {
          conversationId: "c-after",
          title: "After fix",
          workspaceLabel: "w",
          lastModifiedTime: "2026-12-26T16:00:00Z",
          parsed,
        },
      ],
      null,
      {
        globalMs: null,
        projectMs: null,
        lintGateMs: cutoffMs,
        verificationMs: cutoffMs,
      },
    );
    expect(recurred.some((c) => c.id === "verify-ended-failing")).toBe(true);
    expect(recurred.some((c) => c.id === "verify-cache-resets")).toBe(true);
    expect(recurred.some((c) => c.id === "lint-recurring-failures")).toBe(true);
  });

  it("property law: sessions with writes followed by passing verify never emit unverified-edit findings", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.constantFrom("pnpm test", "vitest run", "pytest tests/", "pnpm lint"),
        (writes, verifyCmd) => {
          const toolCalls: Record<string, unknown>[] = [];
          const results: Record<string, unknown>[] = [];
          for (let i = 0; i < writes; i++) {
            toolCalls.push({ name: "write_file", args: { Path: `/tmp/f${i}.ts` } });
            results.push({ type: "GENERIC", step_index: i + 1, status: "DONE", content: "ok" });
          }
          toolCalls.push({ name: "run_command", args: { CommandLine: verifyCmd } });
          results.push({
            type: "GENERIC",
            step_index: writes + 1,
            status: "DONE",
            exit_code: 0,
            content: "passed",
          });

          const parsed = parseTranscriptContent(
            jsonl([{ type: "PLANNER_RESPONSE", step_index: 0, tool_calls: toolCalls }, ...results]),
          );
          const cards = detectRecommendations(
            [{ conversationId: "c1", title: "Verified", workspaceLabel: "w", parsed }],
            null,
          );
          expect(cards.some((c) => c.id === "verify-unverified-edits")).toBe(false);
          expect(cards.some((c) => c.id === "verify-ended-failing")).toBe(false);
        },
      ),
    );
  });
});
