import type {
  RecommendationCard,
  RecommendationEvidence,
  Severity,
  WorkspacePosture,
} from "../shared/types.js";
import type { ParsedTranscript } from "./transcript-parser.js";

export interface SessionForDetection {
  readonly conversationId: string;
  readonly title: string;
  readonly workspaceLabel: string;
  readonly lastModifiedTime?: string;
  readonly parsed: ParsedTranscript;
}

export interface LearnCutoffs {
  readonly globalMs: number | null;
  readonly projectMs: number | null;
  readonly lintGateMs?: number | null;
  readonly verificationMs?: number | null;
}

function isBeforeCutoff(sessionMs: number, cutoffMs: number | null | undefined): boolean {
  return (
    cutoffMs !== null &&
    cutoffMs !== undefined &&
    Number.isFinite(sessionMs) &&
    sessionMs < cutoffMs
  );
}

const MAX_EVIDENCE = 6;

function severityByCount(count: number, highThreshold: number, medThreshold: number): Severity {
  if (count >= highThreshold) return "high";
  if (count >= medThreshold) return "medium";
  return "low";
}

function pushEvidence(list: RecommendationEvidence[], item: RecommendationEvidence): void {
  if (list.length >= MAX_EVIDENCE) return;
  if (list.some((e) => e.conversationId === item.conversationId && e.detail === item.detail)) {
    return;
  }
  list.push(item);
}

export function detectRecommendations(
  sessions: readonly SessionForDetection[],
  posture: WorkspacePosture | null,
  learnCutoffs?: LearnCutoffs,
): readonly RecommendationCard[] {
  const cards: RecommendationCard[] = [];

  // 1. Antigravity rule: read_file / edit_file tool hygiene errors
  let readHygieneCount = 0;
  const readHygieneEvidence: RecommendationEvidence[] = [];
  let editMismatchCount = 0;
  const editMismatchEvidence: RecommendationEvidence[] = [];
  const mcpFailures = new Map<string, { count: number; evidence: RecommendationEvidence[] }>();
  let repeatLoopCount = 0;
  const repeatLoopEvidence: RecommendationEvidence[] = [];

  // 2. Project rule: missing files / shell invocation failures
  let missingFileCount = 0;
  const missingFileEvidence: RecommendationEvidence[] = [];
  const shellFailures = new Map<string, { count: number; evidence: RecommendationEvidence[] }>();

  // 3. Lint gate: recurring lint / typecheck failures
  let lintFailCount = 0;
  const lintFailEvidence: RecommendationEvidence[] = [];

  // 4. Verification gap: unverified edits, failed verify loops, cache resets
  let unverifiedSessionCount = 0;
  const unverifiedEvidence: RecommendationEvidence[] = [];
  let failedVerifySessionCount = 0;
  const failedVerifyEvidence: RecommendationEvidence[] = [];
  let cacheResetTotal = 0;
  const cacheResetEvidence: RecommendationEvidence[] = [];

  for (const s of sessions) {
    const p = s.parsed;
    const sessionMs = s.lastModifiedTime ? Date.parse(s.lastModifiedTime) : Number.NaN;
    const beforeGlobalLearn = isBeforeCutoff(sessionMs, learnCutoffs?.globalMs);
    const beforeProjectLearn = isBeforeCutoff(sessionMs, learnCutoffs?.projectMs);
    const beforeLintLearn =
      beforeProjectLearn || isBeforeCutoff(sessionMs, learnCutoffs?.lintGateMs);
    const beforeVerifyLearn =
      beforeGlobalLearn ||
      beforeProjectLearn ||
      isBeforeCutoff(sessionMs, learnCutoffs?.verificationMs);
    const beforeCacheLearn =
      beforeGlobalLearn || isBeforeCutoff(sessionMs, learnCutoffs?.verificationMs);

    for (const f of p.failedCalls) {
      // Skip failures that occurred before /learn or a rule/AGENTS.md edit in this same session.
      const addressedInGlobal =
        p.lastGlobalLearnStepIndex !== null && f.stepIndex < p.lastGlobalLearnStepIndex;
      const addressedInProject =
        p.lastProjectLearnStepIndex !== null && f.stepIndex < p.lastProjectLearnStepIndex;

      if (f.cause === "read_file:relative_path" || f.cause === "read_file:bad_line_range") {
        if (addressedInGlobal || beforeGlobalLearn) continue;
        readHygieneCount += 1;
        pushEvidence(readHygieneEvidence, {
          conversationId: s.conversationId,
          title: s.title,
          detail: `${f.cause} — ${f.argsPreview}`,
        });
      } else if (f.cause === "read_file:missing_file") {
        if (addressedInProject || beforeProjectLearn) continue;
        missingFileCount += 1;
        pushEvidence(missingFileEvidence, {
          conversationId: s.conversationId,
          title: s.title,
          detail: `missing file: ${f.argsPreview}`,
        });
      } else if (
        f.cause === "edit_file:batch_rejected" ||
        f.cause === "edit_file:target_not_found"
      ) {
        if (addressedInGlobal || beforeGlobalLearn) continue;
        editMismatchCount += 1;
        pushEvidence(editMismatchEvidence, {
          conversationId: s.conversationId,
          title: s.title,
          detail: `${f.cause} — ${f.argsPreview}`,
        });
      } else if (f.cause.startsWith("mcp:")) {
        if (addressedInGlobal || beforeGlobalLearn) continue;
        const entry = mcpFailures.get(f.cause) ?? { count: 0, evidence: [] };
        entry.count += 1;
        pushEvidence(entry.evidence, {
          conversationId: s.conversationId,
          title: s.title,
          detail: `${f.shortError}`,
        });
        mcpFailures.set(f.cause, entry);
      } else if (f.cause === "verify:lint_failed" || f.cause === "verify:typecheck_failed") {
        if (addressedInProject || beforeLintLearn) continue;
        lintFailCount += 1;
        pushEvidence(lintFailEvidence, {
          conversationId: s.conversationId,
          title: s.title,
          detail: `${f.cause} — ${f.argsPreview}`,
        });
      } else if (f.cause.startsWith("shell:")) {
        if (addressedInProject || beforeProjectLearn) continue;
        const entry = shellFailures.get(f.cause) ?? { count: 0, evidence: [] };
        entry.count += 1;
        pushEvidence(entry.evidence, {
          conversationId: s.conversationId,
          title: s.title,
          detail: f.argsPreview,
        });
        shellFailures.set(f.cause, entry);
      }
    }

    for (const rep of p.repeatedCalls) {
      // Only flag repeated identical calls when at least one failed — re-running a passing
      // verify/status command across edits is healthy iteration, not a stuck loop.
      if (rep.failed === 0) continue;
      if (beforeGlobalLearn) continue;
      if (p.lastGlobalLearnStepIndex !== null && rep.lastStepIndex < p.lastGlobalLearnStepIndex) {
        continue;
      }
      repeatLoopCount += rep.count;
      pushEvidence(repeatLoopEvidence, {
        conversationId: s.conversationId,
        title: s.title,
        detail: `${rep.toolName} ×${rep.count} (${rep.failed} failed): ${rep.argsPreview}`,
      });
    }

    if (!beforeVerifyLearn) {
      if (p.verificationStatus === "unverified") {
        unverifiedSessionCount += 1;
        pushEvidence(unverifiedEvidence, {
          conversationId: s.conversationId,
          title: s.title,
          detail: `${p.writeCount} file write${p.writeCount === 1 ? "" : "s"} with no lint/typecheck/test run afterward`,
        });
      } else if (p.verificationStatus === "failed") {
        failedVerifySessionCount += 1;
        pushEvidence(failedVerifyEvidence, {
          conversationId: s.conversationId,
          title: s.title,
          detail: `Last verification command failed after ${p.writeCount} write${p.writeCount === 1 ? "" : "s"}`,
        });
      }
    }

    const relevantResets = beforeCacheLearn
      ? []
      : p.cacheResetEvents.filter(
          (ev) => p.lastGlobalLearnStepIndex === null || ev.stepIndex >= p.lastGlobalLearnStepIndex,
        );
    if (relevantResets.length > 0) {
      cacheResetTotal += relevantResets.length;
      const first = relevantResets[0];
      if (first) {
        pushEvidence(cacheResetEvidence, {
          conversationId: s.conversationId,
          title: s.title,
          detail: `${relevantResets.length}× (${first.kind}: ${first.summary})`,
        });
      }
    }
  }

  if (readHygieneCount >= 2) {
    cards.push({
      id: "ag-read-hygiene",
      target: "antigravity_rule",
      severity: severityByCount(readHygieneCount, 8, 3),
      title: "Tighten read_file path & line-range hygiene",
      summary: `${readHygieneCount} read_file calls failed due to relative paths or invalid line ranges. Add/strengthen an Antigravity rule requiring absolute paths and inclusive EndLine bounds.`,
      suggestedFile: "~/.gemini/config/rules/",
      occurrences: readHygieneCount,
      evidence: readHygieneEvidence,
    });
  }

  if (editMismatchCount >= 2) {
    cards.push({
      id: "ag-edit-hygiene",
      target: "antigravity_rule",
      severity: severityByCount(editMismatchCount, 8, 3),
      title: "Prevent edit_file target mismatches & batch overlaps",
      summary: `${editMismatchCount} edit_file calls were rejected because targets did not match fresh file contents or overlapped inside Edits. Reinforce fresh-read-before-edit and non-overlapping batch rules.`,
      suggestedFile: "~/.gemini/config/rules/",
      occurrences: editMismatchCount,
      evidence: editMismatchEvidence,
    });
  }

  const topMcp = [...mcpFailures.entries()]
    .filter(([, v]) => v.count >= 2)
    .sort((a, b) => b[1].count - a[1].count)[0];
  if (topMcp) {
    const [mcpCause, info] = topMcp;
    cards.push({
      id: `ag-mcp-${mcpCause.replace(/[^a-z0-9]/gi, "-")}`,
      target: "antigravity_rule",
      severity: severityByCount(info.count, 10, 4),
      title: `Document call pattern for ${mcpCause}`,
      summary: `${mcpCause} failed ${info.count} times. Add a short Antigravity rule covering its required argument shape or fallback behavior.`,
      suggestedFile: "~/.gemini/config/rules/",
      occurrences: info.count,
      evidence: info.evidence,
    });
  }

  if (repeatLoopCount >= 3) {
    cards.push({
      id: "ag-repeat-loops",
      target: "antigravity_rule",
      severity: severityByCount(repeatLoopCount, 12, 6),
      title: "Break identical repeated tool-call loops",
      summary: `Agents invoked identical failing (tool + arguments) ≥3× (${repeatLoopCount} total calls). Add a rule requiring a strategy change after 2 identical failures.`,
      suggestedFile: "~/.gemini/config/rules/",
      occurrences: repeatLoopCount,
      evidence: repeatLoopEvidence,
    });
  }

  if (missingFileCount >= 3) {
    cards.push({
      id: "proj-missing-files",
      target: "project_rule",
      severity: severityByCount(missingFileCount, 12, 5),
      title: "Document key paths in project AGENTS.md",
      summary: `Agents guessed nonexistent file paths ${missingFileCount} times. Add a short directory map and canonical config/entry paths to AGENTS.md.`,
      suggestedFile: "AGENTS.md",
      occurrences: missingFileCount,
      evidence: missingFileEvidence,
    });
  }

  const topShell = [...shellFailures.entries()]
    .filter(([, v]) => v.count >= 2)
    .sort((a, b) => b[1].count - a[1].count)[0];
  if (topShell) {
    const [shellCause, info] = topShell;
    cards.push({
      id: "proj-shell-failures",
      target: "project_rule",
      severity: severityByCount(info.count, 8, 3),
      title: `Pin exact CLI command for ${shellCause.replace(/^shell:/, "")}`,
      summary: `${shellCause.replace(/^shell:/, "")} failed ${info.count} times. Record the exact working command, flags, and working directory in project AGENTS.md.`,
      suggestedFile: "AGENTS.md",
      occurrences: info.count,
      evidence: info.evidence,
    });
  }

  if (lintFailCount >= 2) {
    cards.push({
      id: "lint-recurring-failures",
      target: "lint_gate",
      severity: severityByCount(lintFailCount, 8, 3),
      title: "Tighten lint/typecheck feedback loop",
      summary: `Lint or typecheck commands failed ${lintFailCount} times across sessions. Surface the exact lint/typecheck command in AGENTS.md and wire auto-fix / CI gates.`,
      suggestedFile: "AGENTS.md",
      occurrences: lintFailCount,
      evidence: lintFailEvidence,
    });
  }

  if (unverifiedSessionCount >= 1) {
    cards.push({
      id: "verify-unverified-edits",
      target: "verification_gap",
      severity: severityByCount(unverifiedSessionCount, 4, 2),
      title: "Close unverified edit sessions",
      summary: `${unverifiedSessionCount} session${unverifiedSessionCount === 1 ? "" : "s"} modified files without running any lint, typecheck, or test command afterward. Require an explicit verify step before concluding.`,
      suggestedFile: "AGENTS.md",
      occurrences: unverifiedSessionCount,
      evidence: unverifiedEvidence,
    });
  }

  if (failedVerifySessionCount >= 1) {
    cards.push({
      id: "verify-ended-failing",
      target: "verification_gap",
      severity: severityByCount(failedVerifySessionCount, 3, 1),
      title: "Sessions ended with failing verification",
      summary: `${failedVerifySessionCount} session${failedVerifySessionCount === 1 ? "" : "s"} ended while the latest lint/typecheck/test run was still failing. Add a regression test or fix the flaky gate.`,
      suggestedFile: "REVIEW.md",
      occurrences: failedVerifySessionCount,
      evidence: failedVerifyEvidence,
    });
  }

  if (cacheResetTotal >= 2) {
    cards.push({
      id: "verify-cache-resets",
      target: "verification_gap",
      severity: severityByCount(cacheResetTotal, 8, 3),
      title: "Reduce prompt cache resets & compaction thrash",
      summary: `${cacheResetTotal} cache-reset or compaction events invalidated the prompt cache. Start fresh sessions on task boundaries and avoid mid-session model switches.`,
      suggestedFile: "~/.gemini/config/rules/",
      occurrences: cacheResetTotal,
      evidence: cacheResetEvidence,
    });
  }

  // Workspace posture findings (read-only static check)
  if (posture?.exists) {
    if (!posture.hasAgentsMd) {
      cards.push({
        id: "posture-missing-agents-md",
        target: "project_rule",
        severity: "high",
        title: "Add project AGENTS.md with exact verify commands",
        summary: `No AGENTS.md or CLAUDE.md found in ${posture.workspacePath}. Add exact lint/typecheck/test commands and hard boundaries so every session starts aligned.`,
        suggestedFile: "AGENTS.md",
        occurrences: 1,
        evidence: [],
      });
    }
    if (!posture.hasReviewMd) {
      cards.push({
        id: "posture-missing-review-md",
        target: "project_rule",
        severity: "medium",
        title: "Add lean REVIEW.md (repo failure modes & sign-off tiers)",
        summary: `No REVIEW.md found in ${posture.workspacePath}. Capture recurring failure modes, risk tiers, and the regression-test rule in 15–25 lines.`,
        suggestedFile: "REVIEW.md",
        occurrences: 1,
        evidence: [],
      });
    }
    if (posture.detectedStacks.length > 0 && !posture.hasLinterConfig) {
      cards.push({
        id: "posture-missing-linter",
        target: "lint_gate",
        severity: "high",
        title: "Configure a deterministic linter for this repo",
        summary: `Detected stack (${posture.detectedStacks.join(", ")}) without a linter config (biome/ruff/eslint). Wire an off-the-shelf linter with security rules.`,
        suggestedFile: posture.detectedStacks.includes("python") ? "ruff.toml" : "biome.json",
        occurrences: 1,
        evidence: [],
      });
    }
    if (!posture.hasCiWorkflows) {
      cards.push({
        id: "posture-missing-ci",
        target: "verification_gap",
        severity: "medium",
        title: "Wire CI workflow to enforce lint, types, and tests",
        summary: `No .github/workflows/*.yml found in ${posture.workspacePath}. Add a PR gate running lint, typecheck, and tests automatically.`,
        suggestedFile: ".github/workflows/ci.yml",
        occurrences: 1,
        evidence: [],
      });
    }
  }

  const sevRank: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  return cards.sort(
    (a, b) => sevRank[a.severity] - sevRank[b.severity] || b.occurrences - a.occurrences,
  );
}
