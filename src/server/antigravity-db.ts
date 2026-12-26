import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { SessionSummaryRow } from "../shared/types.js";
import { isValidConversationId, resolveConfinedPath } from "./redactor.js";

export interface AntigravityPaths {
  readonly appDir: string;
  readonly dbPath: string;
  readonly brainDir: string;
}

export function defaultAntigravityPaths(appDirOverride?: string): AntigravityPaths {
  const appDir =
    appDirOverride ?? process.env.ANTIGRAVITY_APP_DIR ?? join(homedir(), ".gemini", "antigravity");
  return {
    appDir,
    dbPath: join(appDir, "conversation_summaries.db"),
    brainDir: join(appDir, "brain"),
  };
}

export function parseWorkspaceUris(raw: string): readonly string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.filter((v): v is string => typeof v === "string" && v.length > 0);
      }
    } catch {
      // Fall through to delimiter split.
    }
  }
  return trimmed
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function workspaceUriToPath(uri: string): string | null {
  if (!uri) return null;
  if (uri.startsWith("file://")) {
    try {
      return fileURLToPath(uri);
    } catch {
      return null;
    }
  }
  if (uri.startsWith("/")) return uri;
  return null;
}

export function deriveWorkspaceLabel(uris: readonly string[]): {
  readonly label: string;
  readonly path: string | null;
} {
  for (const uri of uris) {
    const fsPath = workspaceUriToPath(uri);
    if (fsPath) {
      const name = basename(fsPath);
      return { label: name || fsPath, path: fsPath };
    }
  }
  const first = uris[0];
  if (first) {
    return { label: basename(first) || first, path: null };
  }
  return { label: "(no workspace)", path: null };
}

function asString(val: unknown): string {
  return typeof val === "string" ? val : "";
}

function normalizeDbTimestamp(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("0001-")) return "";
  return trimmed;
}

function asNumber(val: unknown): number {
  return typeof val === "number" && Number.isFinite(val) ? val : 0;
}

function openReadOnlyDb(dbPath: string): DatabaseSync | null {
  if (!existsSync(dbPath)) return null;
  return new DatabaseSync(dbPath, { readOnly: true });
}

export function readConversationSummaries(paths: AntigravityPaths): readonly SessionSummaryRow[] {
  const db = openReadOnlyDb(paths.dbPath);
  if (!db) return [];

  try {
    const parentMap = new Map<string, string>();
    try {
      const parentRows = db
        .prepare("SELECT conversation_id, parent_id FROM conversation_parents")
        .all();
      for (const row of parentRows) {
        const cid = asString(row.conversation_id);
        const pid = asString(row.parent_id);
        if (cid && pid) parentMap.set(cid, pid);
      }
    } catch {
      // Optional table on older schemas.
    }

    const rows = db
      .prepare(
        `SELECT
          conversation_id,
          title,
          preview,
          step_count,
          last_modified_time,
          workspace_uris,
          status,
          source,
          project_id,
          agent_name,
          parent_conversation_id,
          nesting_depth,
          last_user_input_time
        FROM conversation_summaries
        ORDER BY last_modified_time DESC`,
      )
      .all();

    const out: SessionSummaryRow[] = [];
    for (const row of rows) {
      const conversationId = asString(row.conversation_id);
      if (!conversationId) continue;
      const uris = parseWorkspaceUris(asString(row.workspace_uris));
      const { label } = deriveWorkspaceLabel(uris);
      const rawSource = asString(row.source);
      const parentId = asString(row.parent_conversation_id) || parentMap.get(conversationId) || "";
      const lastUserInputTime = normalizeDbTimestamp(asString(row.last_user_input_time));
      const lastModifiedTime =
        normalizeDbTimestamp(asString(row.last_modified_time)) || lastUserInputTime;

      out.push({
        conversationId,
        title: asString(row.title) || "(untitled)",
        preview: asString(row.preview),
        stepCount: asNumber(row.step_count),
        lastModifiedTime,
        workspaceUris: uris,
        workspaceLabel: label,
        status: asString(row.status),
        source: rawSource.includes("CLI") ? "cli" : "desktop",
        projectId: asString(row.project_id),
        agentName: asString(row.agent_name),
        parentConversationId: parentId,
        nestingDepth: asNumber(row.nesting_depth),
        lastUserInputTime,
      });
    }
    return out;
  } finally {
    db.close();
  }
}

export interface FtsHit {
  readonly conversationId: string;
  readonly snippet: string;
}

function sanitizeFtsQuery(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/["*^():]/g, "").trim())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return "";
  return tokens.map((t) => `"${t}"`).join(" ");
}

export function searchConversationsFts(
  paths: AntigravityPaths,
  query: string,
  limit = 50,
): readonly FtsHit[] {
  const ftsQuery = sanitizeFtsQuery(query);
  if (!ftsQuery) return [];
  const db = openReadOnlyDb(paths.dbPath);
  if (!db) return [];

  try {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    const rows = db
      .prepare(
        `SELECT
          conversation_id,
          snippet(conversations_fts, -1, '>>>', '<<<', '…', 24) AS hit_snippet
        FROM conversations_fts
        WHERE conversations_fts MATCH ?
        GROUP BY conversation_id
        ORDER BY last_modified_time DESC
        LIMIT ?`,
      )
      .all(ftsQuery, safeLimit);

    const out: FtsHit[] = [];
    for (const row of rows) {
      const conversationId = asString(row.conversation_id);
      if (!conversationId) continue;
      out.push({
        conversationId,
        snippet: asString(row.hit_snippet),
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    db.close();
  }
}

export function getTranscriptPath(
  paths: AntigravityPaths,
  conversationId: string,
  variant: "compact" | "full" = "compact",
): string | null {
  if (!isValidConversationId(conversationId)) return null;
  const filename = variant === "full" ? "transcript_full.jsonl" : "transcript.jsonl";
  const candidate = join(paths.brainDir, conversationId, ".system_generated", "logs", filename);
  return resolveConfinedPath(paths.brainDir, candidate);
}
