import { randomUUID } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  CheckpointRecord,
  ImprovementTarget,
  PeerBaseline,
  SessionListItem,
  SessionSummaryRow,
  VerificationStatus,
  WindowMetrics,
} from "../shared/types.js";
import {
  type AntigravityPaths,
  deriveWorkspaceLabel,
  getTranscriptPath,
} from "./antigravity-db.js";
import { type ParsedTranscript, parseTranscriptFile } from "./transcript-parser.js";

const SCHEMA_VERSION = 2;

interface CachedSessionStats {
  readonly conversationId: string;
  readonly mtimeMs: number;
  readonly sizeBytes: number;
  readonly toolCallCount: number;
  readonly failedCallCount: number;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly outputTokens: number;
  readonly cacheHitRate: number | null;
  readonly reasoningShare: number | null;
  readonly durationSeconds: number | null;
  readonly verificationStatus: VerificationStatus;
  readonly unverifiedEditCount: number;
  readonly cacheResetCount: number;
  readonly learnedInSession: boolean;
}

function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function asNumber(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function asNullableNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function asVerificationStatus(v: unknown): VerificationStatus {
  if (v === "verified" || v === "unverified" || v === "failed" || v === "no_edits") return v;
  return "no_edits";
}

function asImprovementTarget(v: unknown): ImprovementTarget {
  if (
    v === "antigravity_rule" ||
    v === "project_rule" ||
    v === "lint_gate" ||
    v === "verification_gap"
  ) {
    return v;
  }
  return "verification_gap";
}

export class PluginIndexCache {
  private readonly db: DatabaseSync;

  constructor(cacheDbPath: string) {
    mkdirSync(dirname(cacheDbPath), { recursive: true });
    this.db = new DatabaseSync(cacheDbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS session_stats (
        conversation_id TEXT PRIMARY KEY,
        mtime_ms INTEGER NOT NULL,
        size_bytes INTEGER NOT NULL,
        tool_call_count INTEGER NOT NULL,
        failed_call_count INTEGER NOT NULL,
        input_tokens INTEGER NOT NULL,
        cache_read_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        cache_hit_rate REAL,
        reasoning_share REAL,
        duration_seconds INTEGER,
        verification_status TEXT NOT NULL,
        unverified_edit_count INTEGER NOT NULL,
        cache_reset_count INTEGER NOT NULL,
        learned_in_session INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS checkpoints (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        category TEXT NOT NULL,
        workspace TEXT,
        created_at TEXT NOT NULL
      );
    `);

    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
    const existing = row ? asString(row.value) : "";
    if (existing !== String(SCHEMA_VERSION)) {
      this.db.exec(`
        DROP TABLE IF EXISTS session_stats;
        CREATE TABLE session_stats (
          conversation_id TEXT PRIMARY KEY,
          mtime_ms INTEGER NOT NULL,
          size_bytes INTEGER NOT NULL,
          tool_call_count INTEGER NOT NULL,
          failed_call_count INTEGER NOT NULL,
          input_tokens INTEGER NOT NULL,
          cache_read_tokens INTEGER NOT NULL,
          output_tokens INTEGER NOT NULL,
          cache_hit_rate REAL,
          reasoning_share REAL,
          duration_seconds INTEGER,
          verification_status TEXT NOT NULL,
          unverified_edit_count INTEGER NOT NULL,
          cache_reset_count INTEGER NOT NULL,
          learned_in_session INTEGER NOT NULL DEFAULT 0
        );
      `);
      this.db
        .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)")
        .run(String(SCHEMA_VERSION));
    }
  }

  close(): void {
    this.db.close();
  }

  getOrComputeStats(paths: AntigravityPaths, conversationId: string): CachedSessionStats | null {
    const tpath = getTranscriptPath(paths, conversationId, "compact");
    if (!tpath) return null;

    let mtimeMs: number;
    let sizeBytes: number;
    try {
      const st = statSync(tpath);
      mtimeMs = Math.trunc(st.mtimeMs);
      sizeBytes = st.size;
    } catch {
      return null;
    }

    const row = this.db
      .prepare("SELECT * FROM session_stats WHERE conversation_id = ?")
      .get(conversationId);
    if (row && asNumber(row.mtime_ms) === mtimeMs && asNumber(row.size_bytes) === sizeBytes) {
      return {
        conversationId,
        mtimeMs,
        sizeBytes,
        toolCallCount: asNumber(row.tool_call_count),
        failedCallCount: asNumber(row.failed_call_count),
        inputTokens: asNumber(row.input_tokens),
        cacheReadTokens: asNumber(row.cache_read_tokens),
        outputTokens: asNumber(row.output_tokens),
        cacheHitRate: asNullableNumber(row.cache_hit_rate),
        reasoningShare: asNullableNumber(row.reasoning_share),
        durationSeconds: asNullableNumber(row.duration_seconds),
        verificationStatus: asVerificationStatus(row.verification_status),
        unverifiedEditCount: asNumber(row.unverified_edit_count),
        cacheResetCount: asNumber(row.cache_reset_count),
        learnedInSession: asNumber(row.learned_in_session) !== 0,
      };
    }

    let parsed: ParsedTranscript;
    try {
      parsed = parseTranscriptFile(tpath);
    } catch {
      return null;
    }

    const stats: CachedSessionStats = {
      conversationId,
      mtimeMs,
      sizeBytes,
      toolCallCount: parsed.toolCallCount,
      failedCallCount: parsed.failedCallCount,
      inputTokens: parsed.inputTokens,
      cacheReadTokens: parsed.cacheReadTokens,
      outputTokens: parsed.outputTokens,
      cacheHitRate: parsed.cacheHitRate,
      reasoningShare: parsed.reasoningShare,
      durationSeconds: parsed.durationSeconds,
      verificationStatus: parsed.verificationStatus,
      unverifiedEditCount: parsed.unverifiedEditCount,
      cacheResetCount: parsed.cacheResetEvents.length,
      learnedInSession: parsed.learnedInSession,
    };

    this.db
      .prepare(
        `INSERT OR REPLACE INTO session_stats (
          conversation_id, mtime_ms, size_bytes,
          tool_call_count, failed_call_count,
          input_tokens, cache_read_tokens, output_tokens,
          cache_hit_rate, reasoning_share, duration_seconds,
          verification_status, unverified_edit_count, cache_reset_count,
          learned_in_session
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        stats.conversationId,
        stats.mtimeMs,
        stats.sizeBytes,
        stats.toolCallCount,
        stats.failedCallCount,
        stats.inputTokens,
        stats.cacheReadTokens,
        stats.outputTokens,
        stats.cacheHitRate,
        stats.reasoningShare,
        stats.durationSeconds,
        stats.verificationStatus,
        stats.unverifiedEditCount,
        stats.cacheResetCount,
        stats.learnedInSession ? 1 : 0,
      );

    return stats;
  }

  enrichSummaries(
    paths: AntigravityPaths,
    summaries: readonly SessionSummaryRow[],
  ): readonly SessionListItem[] {
    return summaries.map((row) => {
      const stats = this.getOrComputeStats(paths, row.conversationId);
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
      };
    });
  }

  computePeerBaseline(
    paths: AntigravityPaths,
    summaries: readonly SessionSummaryRow[],
    excludeId: string,
    maxPeers = 30,
  ): PeerBaseline {
    const cacheRates: number[] = [];
    const reasoningShares: number[] = [];
    const failureRates: number[] = [];

    for (const s of summaries) {
      if (s.conversationId === excludeId) continue;
      if (s.parentConversationId) continue;
      const stats = this.getOrComputeStats(paths, s.conversationId);
      if (!stats || stats.toolCallCount === 0) continue;
      if (stats.cacheHitRate !== null) cacheRates.push(stats.cacheHitRate);
      if (stats.reasoningShare !== null) reasoningShares.push(stats.reasoningShare);
      failureRates.push(stats.failedCallCount / stats.toolCallCount);
      if (failureRates.length >= maxPeers) break;
    }

    return {
      sampleSize: failureRates.length,
      cacheHitRateMedian: median(cacheRates),
      reasoningShareMedian: median(reasoningShares),
      failureRateMedian: median(failureRates),
    };
  }

  listCheckpoints(workspace?: string | null): readonly CheckpointRecord[] {
    const rows = workspace
      ? this.db
          .prepare(
            "SELECT * FROM checkpoints WHERE workspace = ? OR workspace IS NULL ORDER BY created_at DESC",
          )
          .all(workspace)
      : this.db.prepare("SELECT * FROM checkpoints ORDER BY created_at DESC").all();

    return rows.map((r) => ({
      id: asString(r.id),
      label: asString(r.label),
      category: asImprovementTarget(r.category),
      workspace: typeof r.workspace === "string" && r.workspace.length > 0 ? r.workspace : null,
      createdAt: asString(r.created_at),
    }));
  }

  createCheckpoint(input: {
    readonly label: string;
    readonly category: ImprovementTarget;
    readonly workspace: string | null;
    readonly createdAt?: string;
  }): CheckpointRecord {
    const record: CheckpointRecord = {
      id: randomUUID(),
      label: input.label.trim(),
      category: input.category,
      workspace: input.workspace,
      createdAt: input.createdAt ?? new Date().toISOString(),
    };
    this.db
      .prepare(
        "INSERT INTO checkpoints (id, label, category, workspace, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(record.id, record.label, record.category, record.workspace, record.createdAt);
    return record;
  }

  deleteCheckpoint(id: string): boolean {
    const res = this.db.prepare("DELETE FROM checkpoints WHERE id = ?").run(id);
    return Number(res.changes) > 0;
  }
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const a = sorted[mid - 1];
  const b = sorted[mid];
  if (a === undefined || b === undefined) return null;
  return (a + b) / 2;
}

export function aggregateWindowMetrics(
  label: string,
  items: readonly (SessionListItem & { readonly cacheResetCount: number })[],
): WindowMetrics {
  let totalToolCalls = 0;
  let totalFailedCalls = 0;
  let totalInput = 0;
  let totalCacheRead = 0;
  let editSessions = 0;
  let verifiedSessions = 0;
  let unverifiedSessionCount = 0;
  let cacheResetCount = 0;

  for (const item of items) {
    totalToolCalls += item.toolCallCount;
    totalFailedCalls += item.failedCallCount;
    totalInput += item.inputTokens;
    totalCacheRead += item.cacheReadTokens;
    cacheResetCount += item.cacheResetCount;
    if (item.verificationStatus !== "no_edits") {
      editSessions += 1;
      if (item.verificationStatus === "verified") {
        verifiedSessions += 1;
      } else {
        unverifiedSessionCount += 1;
      }
    }
  }

  const totalInAll = totalInput + totalCacheRead;
  return {
    label,
    sessionCount: items.length,
    totalToolCalls,
    totalFailedCalls,
    toolFailureRate: totalToolCalls > 0 ? totalFailedCalls / totalToolCalls : null,
    cacheHitRate: totalInAll > 0 ? totalCacheRead / totalInAll : null,
    verifiedSessionRate: editSessions > 0 ? verifiedSessions / editSessions : null,
    unverifiedSessionCount,
    cacheResetCount,
  };
}
