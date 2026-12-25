import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import type { AskAiRequest } from "../shared/types.js";
import { defaultAntigravityPaths } from "./antigravity-db.js";
import { copyToSystemClipboard } from "./ide.js";
import { SessionAnalyzerService } from "./service.js";

const APP_URI = "ui://session-analyzer/app.html";
const APP_MIME = "text/html;profile=mcp-app";

const PANE_META = {
  ui: { resourceUri: APP_URI },
  "com.google.antigravity/ui": {
    entrypoints: [
      { type: "aux_pane", title: "Session Analyzer", hideFloatingComposer: true },
      { type: "global", title: "Session Analyzer" },
    ],
  },
};

const APP_ONLY_META = {
  ui: { visibility: ["app"] },
};

function parseDataDir(argv: readonly string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg.startsWith("--data-dir=")) {
      return arg.slice("--data-dir=".length);
    }
    if (arg === "--data-dir" && argv[i + 1]) {
      return argv[i + 1] ?? "";
    }
  }
  return (
    process.env.SESSION_ANALYZER_DATA_DIR ??
    join(homedir(), ".gemini", "antigravity", "plugin_data", "session-analyzer")
  );
}

function loadAppHtml(): string {
  const override = process.env.SESSION_ANALYZER_APP_HTML;
  const distHtml = join(dirname(fileURLToPath(import.meta.url)), "index.html");
  const candidate = override && existsSync(override) ? override : distHtml;
  if (!existsSync(candidate)) {
    return "<!doctype html><html><body><p>Session Analyzer UI bundle not found. Run pnpm build.</p></body></html>";
  }
  return readFileSync(candidate, "utf8");
}

function okResult<T extends Record<string, unknown>>(text: string, structured: T) {
  return {
    content: [{ type: "text" as const, text }],
    structuredContent: structured,
  };
}

async function startConversationViaLs(
  title: string,
  prompt: string,
): Promise<{
  readonly started: boolean;
  readonly conversationId?: string;
  readonly reason?: string;
}> {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf) {
    return {
      started: false,
      reason: "ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN unavailable in MCP server env",
    };
  }
  try {
    const body: Record<string, unknown> = {
      title,
      prompt: [{ text: prompt }],
    };
    if (process.env.ANTIGRAVITY_PROJECT_ID) {
      body.projectId = process.env.ANTIGRAVITY_PROJECT_ID;
    }
    const res = await fetch(`http://${addr}/product.v1.ConversationService/CreateConversation`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": csrf,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      return { started: false, reason: `HTTP ${res.status}` };
    }
    const data: unknown = await res.json();
    if (
      typeof data === "object" &&
      data !== null &&
      "conversation" in data &&
      typeof data.conversation === "object" &&
      data.conversation !== null &&
      "id" in data.conversation &&
      typeof data.conversation.id === "string"
    ) {
      return { started: true, conversationId: data.conversation.id };
    }
    return { started: true };
  } catch (err) {
    return {
      started: false,
      reason: err instanceof Error ? err.message : "CreateConversation request failed",
    };
  }
}

async function main(): Promise<void> {
  const dataDir = parseDataDir(process.argv.slice(2));
  const paths = defaultAntigravityPaths();
  const service = new SessionAnalyzerService(paths, join(dataDir, "index.sqlite"));

  const server = new McpServer({
    name: "session-analyzer",
    version: "0.1.0",
  });

  server.registerResource(
    "session-analyzer-app",
    APP_URI,
    {
      title: "Antigravity Session Analyzer",
      description:
        "Interactive read-only session forensics and perpetual-improvement dashboard for Antigravity.",
      mimeType: APP_MIME,
      _meta: { ui: { prefersBorder: false } },
    },
    async () => ({
      contents: [
        {
          uri: APP_URI,
          mimeType: APP_MIME,
          text: loadAppHtml(),
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    }),
  );

  server.registerTool(
    "open_session_analyzer",
    {
      title: "Session Analyzer",
      description:
        "Open the Antigravity Session Analyzer UI to inspect session performance, failed tool calls, verification gaps, and perpetual-improvement recommendations.",
      inputSchema: {
        conversation_id: z.string().optional(),
        tab: z.enum(["sessions", "improvement"]).optional(),
        workspace: z.string().optional(),
      },
      _meta: PANE_META,
    },
    async (args) => {
      const initialList = service.listSessions({
        limit: 40,
        sort: "recent",
        ...(args.workspace ? { workspace: args.workspace } : {}),
      });
      return okResult(
        `Opened Session Analyzer (${initialList.total} sessions across ${initialList.workspaces.length} workspaces).`,
        {
          initialTab: args.tab ?? "sessions",
          initialConversationId: args.conversation_id ?? null,
          initialWorkspace: args.workspace ?? null,
          sessions: initialList.items,
          total: initialList.total,
          workspaces: initialList.workspaces,
        },
      );
    },
  );

  server.registerTool(
    "list_sessions",
    {
      title: "List Sessions",
      description: "List Antigravity sessions with failure, token, and verification metrics.",
      inputSchema: {
        limit: z.number().int().min(1).max(500).optional(),
        offset: z.number().int().min(0).optional(),
        sort: z.enum(["recent", "worst", "unverified"]).optional(),
        workspace: z.string().optional(),
        source: z.enum(["desktop", "cli"]).optional(),
        include_subagents: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const result = service.listSessions({
        ...(args.limit !== undefined ? { limit: args.limit } : {}),
        ...(args.offset !== undefined ? { offset: args.offset } : {}),
        ...(args.sort !== undefined ? { sort: args.sort } : {}),
        ...(args.workspace ? { workspace: args.workspace } : {}),
        ...(args.source !== undefined ? { source: args.source } : {}),
        ...(args.include_subagents !== undefined
          ? { includeSubagents: args.include_subagents }
          : {}),
      });
      return okResult(`Listed ${result.items.length} of ${result.total} sessions.`, {
        items: result.items,
        total: result.total,
        workspaces: result.workspaces,
      });
    },
  );

  server.registerTool(
    "search_sessions",
    {
      title: "Search Sessions",
      description: "Search sessions by title/ID or full-text FTS5 message content.",
      inputSchema: {
        query: z.string(),
        mode: z.enum(["title", "content"]),
        workspace: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const matches = service.searchSessions({
        query: args.query,
        mode: args.mode,
        ...(args.workspace ? { workspace: args.workspace } : {}),
        ...(args.limit !== undefined ? { limit: args.limit } : {}),
      });
      return okResult(`Found ${matches.length} matching sessions.`, { matches });
    },
  );

  server.registerTool(
    "get_session_detail",
    {
      title: "Get Session Detail",
      description: "Get full read-only forensic telemetry for a single Antigravity conversation.",
      inputSchema: {
        conversation_id: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const detail = service.getSessionDetail(args.conversation_id);
      if (!detail) {
        return okResult("Session not found.", { detail: null });
      }
      return okResult(detail.summary, { detail });
    },
  );

  server.registerTool(
    "get_step_detail",
    {
      title: "Get Step Detail",
      description:
        "Lazily fetch secret-redacted arguments and output tail for a failed step (reads transcript_full.jsonl when available).",
      inputSchema: {
        conversation_id: z.string(),
        step_index: z.number().int().min(0),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const step = service.getStepDetail(args.conversation_id, args.step_index);
      return okResult(step ? `Loaded step ${args.step_index}` : "Step not found.", { step });
    },
  );

  server.registerTool(
    "read_touched_file",
    {
      title: "Read Touched File",
      description:
        "Read-only, secret-redacted preview of a file touched during the specified session (used when side-pane file preview is unavailable).",
      inputSchema: {
        conversation_id: z.string(),
        full_path: z.string().min(1),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const preview = service.readTouchedFile(args.conversation_id, args.full_path);
      return okResult(preview.error ? preview.error : `Previewed ${preview.path}`, { preview });
    },
  );

  server.registerTool(
    "open_touched_file_in_ide",
    {
      title: "Open Touched File in IDE",
      description:
        "Open a file touched during the specified session in a local IDE (Cursor, VS Code, Zed, Antigravity, or system default).",
      inputSchema: {
        conversation_id: z.string(),
        full_path: z.string().min(1),
        ide: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const result = service.openTouchedFileInIde(args.conversation_id, args.full_path, args.ide);
      return okResult(
        result.opened ? `Opened in ${result.ideLabel}.` : (result.error ?? "Failed to open file."),
        result,
      );
    },
  );

  server.registerTool(
    "get_improvement_summary",
    {
      title: "Get Improvement Summary",
      description:
        "Aggregate rolling and checkpoint-delimited friction/verification trends, workspace posture, and ranked recommendations.",
      inputSchema: {
        workspace: z.string().optional(),
        window_days: z.number().int().min(1).max(90).optional(),
        checkpoint_id: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const summary = service.getImprovementSummary({
        ...(args.workspace ? { workspace: args.workspace } : {}),
        ...(args.window_days !== undefined ? { windowDays: args.window_days } : {}),
        ...(args.checkpoint_id ? { checkpointId: args.checkpoint_id } : {}),
      });
      return okResult(
        `Improvement summary: ${summary.recommendations.length} recommendations across ${summary.currentWindow.sessionCount} recent sessions.`,
        { summary },
      );
    },
  );

  server.registerTool(
    "create_checkpoint",
    {
      title: "Record Improvement Checkpoint",
      description:
        "Record a named improvement checkpoint right after applying a standing change (Antigravity rule, project AGENTS.md/REVIEW.md, lint gate, or verification test) so Session Analyzer automatically tracks before/after friction deltas.",
      inputSchema: {
        label: z.string().min(1).max(120),
        category: z.enum(["antigravity_rule", "project_rule", "lint_gate", "verification_gap"]),
        workspace: z
          .string()
          .nullable()
          .optional()
          .describe("Workspace name or absolute path (omit or null for global Antigravity rules)."),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      const rawWs = args.workspace?.trim() || null;
      const normalizedWs = rawWs === null ? null : rawWs.includes("/") ? basename(rawWs) : rawWs;
      const checkpoint = service.createCheckpoint({
        label: args.label,
        category: args.category,
        workspace: normalizedWs,
      });
      return okResult(`Recorded checkpoint "${checkpoint.label}".`, { checkpoint });
    },
  );

  server.registerTool(
    "delete_checkpoint",
    {
      title: "Delete Improvement Checkpoint",
      description: "Delete a saved improvement checkpoint by ID.",
      inputSchema: {
        id: z.string().min(1),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const deleted = service.deleteCheckpoint(args.id);
      return okResult(deleted ? "Deleted checkpoint." : "Checkpoint not found.", { deleted });
    },
  );

  server.registerTool(
    "build_ask_ai_prompt",
    {
      title: "Build Ask AI Prompt",
      description:
        "Generate a secret-redacted forensic prompt referencing the session-retro skill for a session, recommendation card, or workspace.",
      inputSchema: {
        kind: z.enum(["session", "recommendation", "workspace"]),
        conversation_id: z.string().optional(),
        recommendation_id: z.string().optional(),
        workspace: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      let req: AskAiRequest;
      if (args.kind === "session") {
        req = { kind: "session", conversationId: args.conversation_id ?? "" };
      } else if (args.kind === "recommendation") {
        req = {
          kind: "recommendation",
          recommendationId: args.recommendation_id ?? "",
          ...(args.workspace ? { workspace: args.workspace } : {}),
          ...(args.conversation_id ? { conversationId: args.conversation_id } : {}),
        };
      } else {
        req = {
          kind: "workspace",
          ...(args.workspace ? { workspace: args.workspace } : {}),
        };
      }
      const prompt = service.buildAskAiPrompt(req);
      return okResult(prompt ? `Prepared prompt: ${prompt.title}` : "Prompt target not found.", {
        result: prompt,
      });
    },
  );

  server.registerTool(
    "copy_to_clipboard",
    {
      title: "Copy to System Clipboard",
      description:
        "Copy text to the local OS clipboard when the sandboxed iframe blocks navigator.clipboard.",
      inputSchema: {
        text: z.string().min(1).max(200_000),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const result = copyToSystemClipboard(args.text);
      return okResult(
        result.copied ? "Copied to clipboard." : (result.error ?? "Clipboard copy failed."),
        result,
      );
    },
  );

  server.registerTool(
    "start_analysis_chat",
    {
      title: "Start Analysis Chat",
      description:
        "Attempt to create a new Antigravity conversation with the Ask AI prompt via local ConversationService.",
      inputSchema: {
        title: z.string().min(1).max(160),
        prompt: z.string().min(1),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const result = await startConversationViaLs(args.title, args.prompt);
      return okResult(
        result.started
          ? "Started new analysis chat."
          : `Fallback to clipboard (${result.reason ?? "unavailable"}).`,
        result,
      );
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = (): void => {
    service.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err: unknown) => {
  process.stderr.write(
    `session-analyzer server failed: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
