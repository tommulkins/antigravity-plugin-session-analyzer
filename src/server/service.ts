import {
  closeSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  AskAiPromptResult,
  AskAiRequest,
  CheckpointRecord,
  FilePreviewPayload,
  ImprovementSummary,
  ImprovementTarget,
  SearchMatchItem,
  SearchMode,
  SessionDetail,
  SessionListItem,
  SessionSort,
  StepDetailPayload,
  SubagentSummary,
} from "../shared/types.js";
import {
  type AntigravityPaths,
  deriveWorkspaceLabel,
  getTranscriptPath,
  readConversationSummaries,
  searchConversationsFts,
} from "./antigravity-db.js";
import { aggregateWindowMetrics, PluginIndexCache } from "./cache.js";
import { detectRecommendations, type LearnCutoffs, type SessionForDetection } from "./detectors.js";
import { detectAvailableIdes, launchFileInIde } from "./ide.js";
import { inspectWorkspacePosture } from "./posture.js";
import {
  buildRecommendationAskPrompt,
  buildSessionAskPrompt,
  buildWorkspaceAskPrompt,
} from "./prompts.js";
import { redactSecrets, sanitizeHomePath } from "./redactor.js";
import { type ParsedTranscript, parseTranscriptFile, readStepDetail } from "./transcript-parser.js";

export interface ListSessionsOptions {
  readonly limit?: number;
  readonly offset?: number;
  readonly sort?: SessionSort;
  readonly workspace?: string;
  readonly source?: "desktop" | "cli";
  readonly includeSubagents?: boolean;
}

export interface SearchSessionsOptions {
  readonly query: string;
  readonly mode: SearchMode;
  readonly workspace?: string;
  readonly limit?: number;
}

export interface ImprovementSummaryOptions {
  readonly workspace?: string;
  readonly windowDays?: number;
  readonly checkpointId?: string;
}

function latestMtimeMs(filePaths: readonly string[]): number | null {
  let maxMs: number | null = null;
  for (const fp of filePaths) {
    try {
      const ms = statSync(fp).mtimeMs;
      if (Number.isFinite(ms) && (maxMs === null || ms > maxMs)) {
        maxMs = ms;
      }
    } catch {
      // File absent or unreadable.
    }
  }
  return maxMs;
}

function latestDirMtimeMs(dirPath: string): number | null {
  try {
    const entries = readdirSync(dirPath);
    return latestMtimeMs(entries.map((name) => join(dirPath, name)));
  } catch {
    return null;
  }
}

export class SessionAnalyzerService {
  private readonly paths: AntigravityPaths;
  private readonly cache: PluginIndexCache;

  constructor(paths: AntigravityPaths, cacheDbPath: string) {
    this.paths = paths;
    this.cache = new PluginIndexCache(cacheDbPath);
  }

  close(): void {
    this.cache.close();
  }

  listSessions(opts: ListSessionsOptions = {}): {
    readonly items: readonly SessionListItem[];
    readonly total: number;
    readonly workspaces: readonly string[];
  } {
    const summaries = readConversationSummaries(this.paths);
    const workspaces = [...new Set(summaries.map((s) => s.workspaceLabel))].sort((a, b) =>
      a.localeCompare(b),
    );

    let filtered = summaries;
    if (!opts.includeSubagents) {
      filtered = filtered.filter((s) => !s.parentConversationId);
    }
    if (opts.workspace) {
      filtered = filtered.filter((s) => s.workspaceLabel === opts.workspace);
    }
    if (opts.source) {
      filtered = filtered.filter((s) => s.source === opts.source);
    }

    const enriched = [...this.cache.enrichSummaries(this.paths, filtered)];
    const sort = opts.sort ?? "recent";
    if (sort === "worst") {
      enriched.sort(
        (a, b) =>
          b.failedCallCount - a.failedCallCount ||
          b.lastModifiedTime.localeCompare(a.lastModifiedTime),
      );
    } else if (sort === "unverified") {
      const rank = (st: SessionListItem["verificationStatus"]): number => {
        if (st === "failed") return 0;
        if (st === "unverified") return 1;
        if (st === "verified") return 2;
        return 3;
      };
      enriched.sort(
        (a, b) =>
          rank(a.verificationStatus) - rank(b.verificationStatus) ||
          b.unverifiedEditCount - a.unverifiedEditCount ||
          b.lastModifiedTime.localeCompare(a.lastModifiedTime),
      );
    } else {
      enriched.sort((a, b) => b.lastModifiedTime.localeCompare(a.lastModifiedTime));
    }

    const offset = Math.max(0, Math.trunc(opts.offset ?? 0));
    const limit = Math.max(1, Math.min(500, Math.trunc(opts.limit ?? 50)));
    return {
      items: enriched.slice(offset, offset + limit),
      total: enriched.length,
      workspaces,
    };
  }

  searchSessions(opts: SearchSessionsOptions): readonly SearchMatchItem[] {
    const query = opts.query.trim();
    if (!query) return [];
    const limit = Math.max(1, Math.min(100, Math.trunc(opts.limit ?? 40)));
    const summaries = readConversationSummaries(this.paths);
    const byId = new Map(summaries.map((s) => [s.conversationId, s]));

    if (opts.mode === "title") {
      const lower = query.toLowerCase();
      const matched = summaries
        .filter((s) => {
          if (opts.workspace && s.workspaceLabel !== opts.workspace) return false;
          return (
            s.title.toLowerCase().includes(lower) ||
            s.conversationId.toLowerCase().includes(lower) ||
            s.workspaceLabel.toLowerCase().includes(lower)
          );
        })
        .slice(0, limit);

      return matched.map((s) => {
        const st = this.cache.getOrComputeStats(this.paths, s.conversationId);
        return {
          conversationId: s.conversationId,
          title: s.title,
          lastModifiedTime: s.lastModifiedTime,
          workspaceLabel: s.workspaceLabel,
          snippet: redactSecrets(s.preview.slice(0, 180)),
          failedCallCount: st?.failedCallCount ?? 0,
          toolCallCount: st?.toolCallCount ?? 0,
        };
      });
    }

    const hits = searchConversationsFts(this.paths, query, limit * 2);
    const out: SearchMatchItem[] = [];
    for (const hit of hits) {
      const s = byId.get(hit.conversationId);
      if (!s) continue;
      if (opts.workspace && s.workspaceLabel !== opts.workspace) continue;
      const st = this.cache.getOrComputeStats(this.paths, s.conversationId);
      out.push({
        conversationId: s.conversationId,
        title: s.title,
        lastModifiedTime: s.lastModifiedTime,
        workspaceLabel: s.workspaceLabel,
        snippet: redactSecrets(hit.snippet),
        failedCallCount: st?.failedCallCount ?? 0,
        toolCallCount: st?.toolCallCount ?? 0,
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  getSessionDetail(conversationId: string): SessionDetail | null {
    const summaries = readConversationSummaries(this.paths);
    const row = summaries.find((s) => s.conversationId === conversationId);
    if (!row) return null;

    const { label, path: wsPath } = deriveWorkspaceLabel(row.workspaceUris);
    const tpath = getTranscriptPath(this.paths, conversationId, "compact");
    const parsed: ParsedTranscript | null = tpath
      ? parseTranscriptFile(tpath, { workspacePath: wsPath })
      : null;

    const originRow = row.parentConversationId
      ? summaries.find((s) => s.conversationId === row.parentConversationId)
      : undefined;

    const childRows = summaries.filter((s) => s.parentConversationId === conversationId);
    const subagents: SubagentSummary[] = childRows.map((c) => {
      const st = this.cache.getOrComputeStats(this.paths, c.conversationId);
      return {
        conversationId: c.conversationId,
        title: c.title,
        agentName: c.agentName || "Subagent",
        lastModifiedTime: c.lastModifiedTime,
        toolCallCount: st?.toolCallCount ?? 0,
        failedCallCount: st?.failedCallCount ?? 0,
        inputTokens: st?.inputTokens ?? 0,
        cacheReadTokens: st?.cacheReadTokens ?? 0,
        outputTokens: st?.outputTokens ?? 0,
      };
    });

    const peerBaseline = this.cache.computePeerBaseline(this.paths, summaries, conversationId);
    const posture = wsPath ? inspectWorkspacePosture(wsPath) : null;
    const recommendations = parsed
      ? detectRecommendations(
          [{ conversationId, title: row.title, workspaceLabel: label, parsed }],
          posture,
        )
      : [];

    return {
      conversationId,
      title: row.title,
      about: parsed?.about || redactSecrets(row.preview),
      source: row.source,
      workspaceLabel: label,
      workspacePath: wsPath,
      models: parsed?.models ?? [],
      startedAt: parsed?.startedAt ?? null,
      lastModifiedTime: row.lastModifiedTime,
      durationSeconds: parsed?.durationSeconds ?? null,
      stepCount: parsed?.stepCount ?? row.stepCount,
      userTurnCount: parsed?.userTurnCount ?? 0,
      toolCallCount: parsed?.toolCallCount ?? 0,
      failedCallCount: parsed?.failedCallCount ?? 0,
      benignNonzeroCount: parsed?.benignNonzeroCount ?? 0,
      unrecordedExitCount: parsed?.unrecordedExitCount ?? 0,
      inputTokens: parsed?.inputTokens ?? 0,
      cacheReadTokens: parsed?.cacheReadTokens ?? 0,
      outputTokens: parsed?.outputTokens ?? 0,
      cacheHitRate: parsed?.cacheHitRate ?? null,
      reasoningTokensEst: parsed?.reasoningTokensEst ?? 0,
      reasoningShare: parsed?.reasoningShare ?? null,
      summary: parsed?.summary ?? "No local transcript available",
      verificationStatus: parsed?.verificationStatus ?? "no_edits",
      writeCount: parsed?.writeCount ?? 0,
      learnedInSession: parsed?.learnedInSession ?? false,
      lastLearnStepIndex: parsed?.lastLearnStepIndex ?? null,
      verifyEvents: parsed?.verifyEvents ?? [],
      toolBreakdown: parsed?.toolBreakdown ?? [],
      failedCalls: parsed?.failedCalls ?? [],
      repeatedCalls: parsed?.repeatedCalls ?? [],
      filesTouched: parsed?.filesTouched ?? [],
      cacheResetEvents: parsed?.cacheResetEvents ?? [],
      contextSeries: parsed?.contextSeries ?? [],
      biggestContextJump: parsed?.biggestContextJump ?? null,
      deepestReasoningTurn: parsed?.deepestReasoningTurn ?? null,
      origin: originRow
        ? { conversationId: originRow.conversationId, title: originRow.title }
        : row.parentConversationId
          ? { conversationId: row.parentConversationId, title: "(parent session)" }
          : null,
      subagents,
      peerBaseline,
      recommendations,
    };
  }

  getStepDetail(conversationId: string, stepIndex: number): StepDetailPayload | null {
    const compactPath = getTranscriptPath(this.paths, conversationId, "compact");
    const fullPath = getTranscriptPath(this.paths, conversationId, "full");
    return readStepDetail(compactPath, fullPath, conversationId, stepIndex);
  }

  readTouchedFile(conversationId: string, fullPath: string): FilePreviewPayload {
    const displayPath = sanitizeHomePath(fullPath);
    const availableIdes = detectAvailableIdes();
    const detail = this.getSessionDetail(conversationId);
    const allowed = detail?.filesTouched.some((f) => f.fullPath === fullPath) ?? false;
    if (!allowed) {
      return {
        path: displayPath,
        fullPath,
        exists: false,
        isBinary: false,
        truncated: false,
        totalLines: 0,
        content: "",
        availableIdes,
        error: "Only files touched in the selected session can be previewed.",
      };
    }

    let realPath: string;
    let fileSize = 0;
    try {
      const st = lstatSync(fullPath);
      realPath = realpathSync(fullPath);
      const realSt = st.isSymbolicLink() ? lstatSync(realPath) : st;
      if (!realSt.isFile()) {
        return {
          path: displayPath,
          fullPath,
          exists: true,
          isBinary: false,
          truncated: false,
          totalLines: 0,
          content: "",
          availableIdes,
          error: "Path is not a regular file.",
        };
      }
      fileSize = realSt.size;
    } catch {
      return {
        path: displayPath,
        fullPath,
        exists: false,
        isBinary: false,
        truncated: false,
        totalLines: 0,
        content: "",
        availableIdes,
        error: "File no longer exists on disk.",
      };
    }

    const MAX_BYTES = 64 * 1024;
    const MAX_LINES = 400;
    const toRead = Math.min(fileSize, MAX_BYTES);
    const buf = Buffer.alloc(toRead);
    let bytesRead = 0;
    const fd = openSync(realPath, "r");
    try {
      bytesRead = readSync(fd, buf, 0, toRead, 0);
    } finally {
      closeSync(fd);
    }

    const slice = buf.subarray(0, bytesRead);
    if (slice.includes(0)) {
      return {
        path: displayPath,
        fullPath,
        exists: true,
        isBinary: true,
        truncated: false,
        totalLines: 0,
        content: "",
        availableIdes,
        error: "Binary file — use Open in IDE or Copy path.",
      };
    }

    const rawText = slice.toString("utf8");
    const lines = rawText.split(/\r?\n/);
    const truncatedByBytes = fileSize > MAX_BYTES;
    const truncatedByLines = lines.length > MAX_LINES;
    const shownLines = truncatedByLines ? lines.slice(0, MAX_LINES) : lines;

    return {
      path: displayPath,
      fullPath,
      exists: true,
      isBinary: false,
      truncated: truncatedByBytes || truncatedByLines,
      totalLines: lines.length,
      content: redactSecrets(shownLines.join("\n")),
      availableIdes,
    };
  }

  openTouchedFileInIde(
    conversationId: string,
    fullPath: string,
    ideId?: string,
  ): { readonly opened: boolean; readonly ideLabel: string; readonly error?: string } {
    const detail = this.getSessionDetail(conversationId);
    const allowed = detail?.filesTouched.some((f) => f.fullPath === fullPath) ?? false;
    if (!allowed) {
      return {
        opened: false,
        ideLabel: "",
        error: "Only files touched in the selected session can be opened.",
      };
    }
    let realPath: string;
    try {
      const st = lstatSync(fullPath);
      realPath = realpathSync(fullPath);
      const realSt = st.isSymbolicLink() ? lstatSync(realPath) : st;
      if (!realSt.isFile()) {
        return { opened: false, ideLabel: "", error: "Path is not a regular file." };
      }
    } catch {
      return { opened: false, ideLabel: "", error: "File no longer exists on disk." };
    }
    return launchFileInIde(realPath, ideId);
  }

  getImprovementSummary(opts: ImprovementSummaryOptions = {}): ImprovementSummary {
    const windowDays = Math.max(1, Math.min(90, Math.trunc(opts.windowDays ?? 7)));
    const summaries = readConversationSummaries(this.paths);
    const workspaces = [...new Set(summaries.map((s) => s.workspaceLabel))].sort((a, b) =>
      a.localeCompare(b),
    );

    const workspace = opts.workspace ?? null;
    const scoped = summaries.filter(
      (s) => !s.parentConversationId && (workspace === null || s.workspaceLabel === workspace),
    );

    const enriched = scoped.map((row) => {
      const stats = this.cache.getOrComputeStats(this.paths, row.conversationId);
      const { label, path: wsPath } = deriveWorkspaceLabel(row.workspaceUris);
      return {
        conversationId: row.conversationId,
        title: row.title,
        lastModifiedTime: row.lastModifiedTime,
        workspaceLabel: label,
        workspacePath: wsPath,
        source: row.source,
        stepCount: row.stepCount,
        parentConversationId: row.parentConversationId,
        nestingDepth: row.nestingDepth,
        toolCallCount: stats?.toolCallCount ?? 0,
        failedCallCount: stats?.failedCallCount ?? 0,
        inputTokens: stats?.inputTokens ?? 0,
        cacheReadTokens: stats?.cacheReadTokens ?? 0,
        outputTokens: stats?.outputTokens ?? 0,
        cacheHitRate: stats?.cacheHitRate ?? null,
        durationSeconds: stats?.durationSeconds ?? null,
        verificationStatus: stats?.verificationStatus ?? "no_edits",
        unverifiedEditCount: stats?.unverifiedEditCount ?? 0,
        learnedInSession: stats?.learnedInSession ?? false,
        hasTranscript: stats !== null,
        cacheResetCount: stats?.cacheResetCount ?? 0,
      };
    });

    const nowMs = Date.now();
    const dayMs = 86_400_000;
    const curCutoff = nowMs - windowDays * dayMs;
    const prevCutoff = nowMs - windowDays * 2 * dayMs;

    const curItems = enriched.filter((i) => Date.parse(i.lastModifiedTime) >= curCutoff);
    const prevItems = enriched.filter((i) => {
      const ms = Date.parse(i.lastModifiedTime);
      return ms >= prevCutoff && ms < curCutoff;
    });

    const checkpoints = this.cache.listCheckpoints(workspace);
    const activeCheckpoint =
      (opts.checkpointId ? checkpoints.find((c) => c.id === opts.checkpointId) : checkpoints[0]) ??
      null;

    let beforeCheckpoint = null;
    let afterCheckpoint = null;
    if (activeCheckpoint) {
      const cpMs = Date.parse(activeCheckpoint.createdAt);
      const beforeItems = enriched.filter((i) => Date.parse(i.lastModifiedTime) < cpMs);
      const afterItems = enriched.filter((i) => Date.parse(i.lastModifiedTime) >= cpMs);
      beforeCheckpoint = aggregateWindowMetrics(`Before "${activeCheckpoint.label}"`, beforeItems);
      afterCheckpoint = aggregateWindowMetrics(`After "${activeCheckpoint.label}"`, afterItems);
    }

    // Parse up to 40 most recent transcripts in scope for deep tool & detector analysis.
    const recentForDetection: SessionForDetection[] = [];
    const toolAgg = new Map<string, { failed: number; total: number }>();
    let globalLearnMs: number | null = latestDirMtimeMs(
      join(homedir(), ".gemini", "config", "rules"),
    );
    let projectLearnMs: number | null = null;

    for (const item of enriched.slice(0, 40)) {
      const tpath = getTranscriptPath(this.paths, item.conversationId, "compact");
      if (!tpath) continue;
      try {
        const parsed = parseTranscriptFile(tpath);
        const itemMs = Date.parse(item.lastModifiedTime);
        if (Number.isFinite(itemMs)) {
          if (
            parsed.lastGlobalLearnStepIndex !== null &&
            (globalLearnMs === null || itemMs > globalLearnMs)
          ) {
            globalLearnMs = itemMs;
          }
          if (
            parsed.lastProjectLearnStepIndex !== null &&
            (projectLearnMs === null || itemMs > projectLearnMs)
          ) {
            projectLearnMs = itemMs;
          }
        }
        recentForDetection.push({
          conversationId: item.conversationId,
          title: item.title,
          workspaceLabel: item.workspaceLabel,
          lastModifiedTime: item.lastModifiedTime,
          parsed,
        });
        for (const tb of parsed.toolBreakdown) {
          const prev = toolAgg.get(tb.name) ?? { failed: 0, total: 0 };
          prev.failed += tb.failed;
          prev.total += tb.count;
          toolAgg.set(tb.name, prev);
        }
      } catch {
        // Skip unreadable transcript.
      }
    }

    const wsPath = workspace
      ? (enriched.find((e) => e.workspacePath !== null)?.workspacePath ?? null)
      : null;
    if (wsPath) {
      const repoRuleMs = latestMtimeMs([
        join(wsPath, "AGENTS.md"),
        join(wsPath, "REVIEW.md"),
        join(wsPath, "CLAUDE.md"),
      ]);
      if (repoRuleMs !== null && (projectLearnMs === null || repoRuleMs > projectLearnMs)) {
        projectLearnMs = repoRuleMs;
      }
    }
    let lintGateMs: number | null = null;
    let verificationMs: number | null = null;
    for (const cp of checkpoints) {
      const cpMs = Date.parse(cp.createdAt);
      if (!Number.isFinite(cpMs)) continue;
      if (cp.category === "antigravity_rule" && (globalLearnMs === null || cpMs > globalLearnMs)) {
        globalLearnMs = cpMs;
      } else if (
        cp.category === "project_rule" &&
        (projectLearnMs === null || cpMs > projectLearnMs)
      ) {
        projectLearnMs = cpMs;
      } else if (cp.category === "lint_gate" && (lintGateMs === null || cpMs > lintGateMs)) {
        lintGateMs = cpMs;
      } else if (
        cp.category === "verification_gap" &&
        (verificationMs === null || cpMs > verificationMs)
      ) {
        verificationMs = cpMs;
      }
    }

    const posture = wsPath ? inspectWorkspacePosture(wsPath) : null;
    const learnCutoffs: LearnCutoffs = {
      globalMs: globalLearnMs,
      projectMs: projectLearnMs,
      lintGateMs,
      verificationMs,
    };
    const recommendations = detectRecommendations(recentForDetection, posture, learnCutoffs);

    const topFailingTools = [...toolAgg.entries()]
      .filter(([, v]) => v.failed > 0)
      .map(([name, v]) => ({
        name,
        failed: v.failed,
        total: v.total,
        rate: v.total > 0 ? v.failed / v.total : 0,
      }))
      .sort((a, b) => b.failed - a.failed || b.rate - a.rate)
      .slice(0, 12);

    return {
      workspace,
      workspaces,
      currentWindow: aggregateWindowMetrics(`Last ${windowDays}d`, curItems),
      previousWindow: aggregateWindowMetrics(`Prior ${windowDays}d`, prevItems),
      activeCheckpoint,
      beforeCheckpoint,
      afterCheckpoint,
      checkpoints,
      posture,
      topFailingTools,
      recommendations,
    };
  }

  listCheckpoints(workspace?: string | null): readonly CheckpointRecord[] {
    return this.cache.listCheckpoints(workspace);
  }

  createCheckpoint(input: {
    readonly label: string;
    readonly category: ImprovementTarget;
    readonly workspace: string | null;
    readonly createdAt?: string;
  }): CheckpointRecord {
    return this.cache.createCheckpoint(input);
  }

  deleteCheckpoint(id: string): boolean {
    return this.cache.deleteCheckpoint(id);
  }

  buildAskAiPrompt(req: AskAiRequest): AskAiPromptResult | null {
    switch (req.kind) {
      case "session": {
        const detail = this.getSessionDetail(req.conversationId);
        return detail ? buildSessionAskPrompt(detail) : null;
      }
      case "recommendation": {
        if (req.conversationId) {
          const detail = this.getSessionDetail(req.conversationId);
          const card = detail?.recommendations.find((r) => r.id === req.recommendationId);
          if (card) return buildRecommendationAskPrompt(card, detail?.workspaceLabel ?? null);
        }
        const summary = this.getImprovementSummary(
          req.workspace ? { workspace: req.workspace } : {},
        );
        const card = summary.recommendations.find((r) => r.id === req.recommendationId);
        return card ? buildRecommendationAskPrompt(card, summary.workspace) : null;
      }
      case "workspace": {
        const summary = this.getImprovementSummary(
          req.workspace ? { workspace: req.workspace } : {},
        );
        return buildWorkspaceAskPrompt(summary);
      }
      default: {
        const _exhaustive: never = req;
        return _exhaustive;
      }
    }
  }
}
