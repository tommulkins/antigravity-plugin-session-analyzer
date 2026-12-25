import type {
  AskAiPromptResult,
  ImprovementSummary,
  RecommendationCard,
  SessionDetail,
} from "../shared/types.js";
import { redactSecrets } from "./redactor.js";

function fmtPct(v: number | null): string {
  return v === null ? "n/a" : `${Math.round(v * 100)}%`;
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function fmtDur(s: number | null): string {
  if (s === null) return "n/a";
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

export function buildSessionAskPrompt(detail: SessionDetail): AskAiPromptResult {
  const lines: string[] = [
    "Use the `session-retro` skill to analyze this Antigravity session and propose concrete, minimal improvements to Antigravity rules, project AGENTS.md/REVIEW.md, linting, or verification gates.",
    "",
    "## Session Telemetry",
    `- Conversation ID: ${detail.conversationId}`,
    `- Title: ${detail.title}`,
    `- Workspace: ${detail.workspaceLabel}${detail.workspacePath ? ` (${detail.workspacePath})` : ""}`,
    `- Source: ${detail.source}${detail.models.length ? ` · Models: ${detail.models.join(", ")}` : ""}`,
    `- Duration: ${fmtDur(detail.durationSeconds)} · Steps: ${detail.stepCount} · Tool calls: ${detail.toolCallCount} (${detail.failedCallCount} failed)`,
    `- Tokens: input ${fmtTokens(detail.inputTokens)} · cache read ${fmtTokens(detail.cacheReadTokens)} · output ${fmtTokens(detail.outputTokens)} · cache hit ${fmtPct(detail.cacheHitRate)}`,
    `- Verification status: ${detail.verificationStatus} (${detail.writeCount} file writes, ${detail.verifyEvents.length} verify commands)`,
  ];

  if (detail.peerBaseline.sampleSize > 0) {
    lines.push(
      `- Peer baseline (median of ${detail.peerBaseline.sampleSize} recent sessions): cache hit ${fmtPct(detail.peerBaseline.cacheHitRateMedian)}, tool failure rate ${fmtPct(detail.peerBaseline.failureRateMedian)}, reasoning share ${fmtPct(detail.peerBaseline.reasoningShareMedian)}.`,
    );
  }

  if (detail.summary) {
    lines.push(`- Summary: ${detail.summary}`);
  }

  if (detail.toolBreakdown.length > 0) {
    lines.push("", "## Tool Breakdown");
    for (const t of detail.toolBreakdown.slice(0, 12)) {
      lines.push(
        `- ${t.name}: ${t.count} calls${t.failed ? ` (${t.failed} failed)` : ""}, ~${fmtTokens(t.estResultTokens)} result tokens`,
      );
    }
  }

  if (detail.repeatedCalls.length > 0) {
    lines.push("", "## Repeated Calls (≥3× — treat each as ONE root cause)");
    for (const rep of detail.repeatedCalls.slice(0, 8)) {
      lines.push(
        `- ${rep.toolName} ×${rep.count}${rep.failed ? ` (${rep.failed} failed)` : ""}: ${rep.argsPreview}`,
      );
    }
  }

  if (detail.failedCalls.length > 0) {
    lines.push("", "## Failed Calls (up to 15)");
    for (const f of detail.failedCalls.slice(0, 15)) {
      lines.push(`- [step ${f.stepIndex}] ${f.cause}: ${f.argsPreview} → ${f.shortError}`);
    }
  }

  if (detail.cacheResetEvents.length > 0) {
    lines.push("", "## Cache-Reset / Compaction Events");
    for (const ev of detail.cacheResetEvents.slice(0, 10)) {
      lines.push(`- [step ${ev.stepIndex}] ${ev.kind}: ${ev.summary}`);
    }
  }

  if (detail.recommendations.length > 0) {
    lines.push("", "## Deterministic Findings");
    for (const rec of detail.recommendations.slice(0, 6)) {
      lines.push(`- [${rec.target}] (${rec.severity}) ${rec.title} → ${rec.suggestedFile}`);
    }
  }

  lines.push(
    "",
    "## What to Produce",
    "1. Group failures by root cause (not per-retry).",
    "2. Identify the single highest-leverage standing change (Antigravity rule, project AGENTS.md/REVIEW.md, lint rule, or verification test) that would have prevented the waste.",
    "3. Draft the exact minimal diff and ask before applying it.",
    "4. Once applied, call `create_checkpoint` on the `session-analyzer` MCP server so before/after deltas are tracked automatically.",
  );

  return {
    title: `Retro: ${detail.title}`,
    prompt: redactSecrets(lines.join("\n")),
  };
}

export function buildRecommendationAskPrompt(
  card: RecommendationCard,
  workspace: string | null,
): AskAiPromptResult {
  const lines: string[] = [
    "Use the `session-retro` skill to resolve this recurring Antigravity friction finding with a concrete, minimal standing change.",
    "",
    `## Finding: ${card.title}`,
    `- Target category: ${card.target}`,
    `- Severity: ${card.severity} (${card.occurrences} occurrences)`,
    `- Suggested file: ${card.suggestedFile}`,
    `- Workspace: ${workspace ?? "All workspaces"}`,
    `- Diagnosis: ${card.summary}`,
  ];

  if (card.evidence.length > 0) {
    lines.push("", "## Evidence");
    for (const ev of card.evidence) {
      lines.push(`- [${ev.conversationId}] ${ev.title}: ${ev.detail}`);
    }
  }

  lines.push(
    "",
    "## Deliverable",
    `Inspect \`${card.suggestedFile}\` (if it exists), draft the minimal rule/config/test change that prevents this class of failure, and show how to verify it. Ask before modifying files. Once applied, call \`create_checkpoint\` on the \`session-analyzer\` MCP server (category: \`${card.target}\`) to record the baseline automatically.`,
  );

  return {
    title: `Fix: ${card.title}`,
    prompt: redactSecrets(lines.join("\n")),
  };
}

export function buildWorkspaceAskPrompt(summary: ImprovementSummary): AskAiPromptResult {
  const cur = summary.currentWindow;
  const prev = summary.previousWindow;
  const lines: string[] = [
    "Use the `session-retro` skill to run a perpetual-improvement review across recent Antigravity sessions and propose the top 1–2 standing changes to rules, linting, or verification.",
    "",
    `## Scope: ${summary.workspace ?? "All workspaces"}`,
    `- Current (${cur.label}): ${cur.sessionCount} sessions · ${cur.totalToolCalls} tool calls · failure rate ${fmtPct(cur.toolFailureRate)} · cache hit ${fmtPct(cur.cacheHitRate)} · verified edit rate ${fmtPct(cur.verifiedSessionRate)}`,
    `- Previous (${prev.label}): ${prev.sessionCount} sessions · failure rate ${fmtPct(prev.toolFailureRate)} · cache hit ${fmtPct(prev.cacheHitRate)} · verified edit rate ${fmtPct(prev.verifiedSessionRate)}`,
  ];

  if (summary.posture?.exists && summary.posture.missingGates.length > 0) {
    lines.push(
      `- Missing repo gates (${summary.posture.workspacePath}): ${summary.posture.missingGates.join("; ")}`,
    );
  }

  if (summary.topFailingTools.length > 0) {
    lines.push("", "## Top Failing Tools");
    for (const t of summary.topFailingTools.slice(0, 8)) {
      lines.push(`- ${t.name}: ${t.failed}/${t.total} (${Math.round(t.rate * 100)}%)`);
    }
  }

  if (summary.recommendations.length > 0) {
    lines.push("", "## Ranked Recommendations");
    for (const rec of summary.recommendations.slice(0, 6)) {
      lines.push(
        `- [${rec.target}] (${rec.severity}, ${rec.occurrences}×) ${rec.title} → ${rec.suggestedFile}`,
      );
    }
  }

  lines.push(
    "",
    "## Deliverable",
    "Pick the top 1–2 changes with highest compounding payoff, draft the exact minimal diffs, and ask before applying. Once applied, call `create_checkpoint` on the `session-analyzer` MCP server so before/after deltas are tracked automatically.",
  );

  return {
    title: `Improvement Review: ${summary.workspace ?? "All workspaces"}`,
    prompt: redactSecrets(lines.join("\n")),
  };
}
