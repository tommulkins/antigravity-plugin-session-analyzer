import { App, applyDocumentTheme, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import type {
  AskAiPromptResult,
  AskAiRequest,
  FilePreviewPayload,
  ImprovementSummary,
  SearchMatchItem,
  SearchMode,
  SessionDetail,
  SessionListItem,
  SessionSort,
  StepDetailPayload,
} from "../shared/types.js";
import { AskAiModal } from "./components/AskAiModal.js";
import { FilePreviewModal } from "./components/FilePreviewModal.js";
import { ImprovementView } from "./components/ImprovementView.js";
import { SessionsView } from "./components/SessionsView.js";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const ToggleAuxPaneResultSchema = z.object({ isError: z.boolean().optional() }).passthrough();

export function AppRoot() {
  const appRef = useRef<App | null>(null);
  const [connected, setConnected] = useState(false);
  const [canMessage, setCanMessage] = useState(false);

  const [tab, setTab] = useState<"sessions" | "improvement">("sessions");
  const [sessions, setSessions] = useState<readonly SessionListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [workspaces, setWorkspaces] = useState<readonly string[]>([]);
  const [limit, setLimit] = useState(40);
  const [sort, setSort] = useState<SessionSort>("recent");
  const [workspace, setWorkspace] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"" | "desktop" | "cli">("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMode, setSearchMode] = useState<SearchMode>("title");
  const [searchMatches, setSearchMatches] = useState<readonly SearchMatchItem[] | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [windowDays, setWindowDays] = useState(7);
  const [checkpointId, setCheckpointId] = useState("");
  const [improvement, setImprovement] = useState<ImprovementSummary | null>(null);
  const [loadingImprovement, setLoadingImprovement] = useState(false);

  const [askAiModal, setAskAiModal] = useState<AskAiPromptResult | null>(null);
  const [filePreview, setFilePreview] = useState<FilePreviewPayload | null>(null);
  const [selectedIde, setSelectedIde] = useState<string>("");
  const [notice, setNotice] = useState<string>("");

  const callTool = useCallback(
    async (
      name: string,
      args: Record<string, unknown>,
    ): Promise<Record<string, unknown> | null> => {
      const app = appRef.current;
      if (!app) return null;
      try {
        const res = await app.callServerTool({ name, arguments: args });
        if (isRecord(res.structuredContent)) {
          return res.structuredContent;
        }
      } catch {
        // Handled cleanly by callers.
      }
      return null;
    },
    [],
  );

  const fetchSessions = useCallback(
    async (opts: {
      sortVal: SessionSort;
      wsVal: string;
      srcVal: "" | "desktop" | "cli";
      limVal: number;
    }) => {
      const res = await callTool("list_sessions", {
        limit: opts.limVal,
        sort: opts.sortVal,
        ...(opts.wsVal ? { workspace: opts.wsVal } : {}),
        ...(opts.srcVal ? { source: opts.srcVal } : {}),
      });
      if (!res) return;
      if (Array.isArray(res.items)) setSessions(res.items as readonly SessionListItem[]);
      if (typeof res.total === "number") setTotal(res.total);
      if (Array.isArray(res.workspaces)) setWorkspaces(res.workspaces as readonly string[]);
    },
    [callTool],
  );

  const fetchDetail = useCallback(
    async (conversationId: string) => {
      setSelectedId(conversationId);
      setLoadingDetail(true);
      try {
        const res = await callTool("get_session_detail", { conversation_id: conversationId });
        if (res && isRecord(res.detail)) {
          setDetail(res.detail as unknown as SessionDetail);
        } else {
          setDetail(null);
        }
      } finally {
        setLoadingDetail(false);
      }
    },
    [callTool],
  );

  const fetchImprovement = useCallback(
    async (wsVal: string, daysVal: number, cpId: string) => {
      setLoadingImprovement(true);
      try {
        const res = await callTool("get_improvement_summary", {
          window_days: daysVal,
          ...(wsVal ? { workspace: wsVal } : {}),
          ...(cpId ? { checkpoint_id: cpId } : {}),
        });
        if (res && isRecord(res.summary)) {
          setImprovement(res.summary as unknown as ImprovementSummary);
        }
      } finally {
        setLoadingImprovement(false);
      }
    },
    [callTool],
  );

  useEffect(() => {
    const app = new App({ name: "Session Analyzer", version: "0.1.0" }, {});
    appRef.current = app;

    app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    app.ontoolresult = (result) => {
      const sc = result.structuredContent;
      if (!isRecord(sc)) return;
      if (sc.initialTab === "improvement" || sc.initialTab === "sessions") {
        setTab(sc.initialTab);
      }
      if (typeof sc.initialWorkspace === "string") {
        setWorkspace(sc.initialWorkspace);
      }
      if (Array.isArray(sc.sessions)) {
        setSessions(sc.sessions as readonly SessionListItem[]);
      }
      if (typeof sc.total === "number") setTotal(sc.total);
      if (Array.isArray(sc.workspaces)) {
        setWorkspaces(sc.workspaces as readonly string[]);
      }
      if (typeof sc.initialConversationId === "string" && sc.initialConversationId) {
        void fetchDetail(sc.initialConversationId);
      }
    };

    void app.connect().then(() => {
      const ctx = app.getHostContext();
      if (ctx?.theme) applyDocumentTheme(ctx.theme);
      if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
      const caps = app.getHostCapabilities();
      setCanMessage(Boolean(caps && "message" in caps && caps.message));
      setConnected(true);
      void fetchSessions({ sortVal: "recent", wsVal: "", srcVal: "", limVal: 40 });
    });
  }, [fetchDetail, fetchSessions]);

  useEffect(() => {
    if (!connected) return;
    void fetchSessions({ sortVal: sort, wsVal: workspace, srcVal: sourceFilter, limVal: limit });
  }, [connected, sort, workspace, sourceFilter, limit, fetchSessions]);

  useEffect(() => {
    if (!connected) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchMatches(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void callTool("search_sessions", {
        query: trimmed,
        mode: searchMode,
        ...(workspace ? { workspace } : {}),
        limit: 40,
      }).then((res) => {
        if (res && Array.isArray(res.matches)) {
          setSearchMatches(res.matches as readonly SearchMatchItem[]);
        }
      });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [connected, searchQuery, searchMode, workspace, callTool]);

  useEffect(() => {
    if (!connected || tab !== "improvement") return;
    void fetchImprovement(workspace, windowDays, checkpointId);
  }, [connected, tab, workspace, windowDays, checkpointId, fetchImprovement]);

  const handleFetchStepDetail = async (
    conversationId: string,
    stepIndex: number,
  ): Promise<StepDetailPayload | null> => {
    const res = await callTool("get_step_detail", {
      conversation_id: conversationId,
      step_index: stepIndex,
    });
    if (res && isRecord(res.step)) {
      return res.step as unknown as StepDetailPayload;
    }
    return null;
  };

  const handleOpenFile = async (filePath: string) => {
    const app = appRef.current;
    if (!app) return;
    if (!filePath.startsWith("/")) {
      setNotice("Only absolute workspace paths can be previewed.");
      return;
    }
    const encodedPath = filePath
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    try {
      const res = await app.request(
        {
          method: "com.google.antigravity/toggle-aux-pane",
          params: { tabType: "fileView", uri: `file://${encodedPath}` },
        },
        ToggleAuxPaneResultSchema,
      );
      if (!res.isError) {
        return;
      }
    } catch {
      // Fall through to in-app read-only preview modal.
    }

    if (!selectedId) return;
    const previewRes = await callTool("read_touched_file", {
      conversation_id: selectedId,
      full_path: filePath,
    });
    if (previewRes && isRecord(previewRes.preview)) {
      setFilePreview(previewRes.preview as unknown as FilePreviewPayload);
    } else {
      setNotice("Could not load file preview.");
    }
  };

  const handleCopyText = useCallback(
    async (text: string): Promise<boolean> => {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Sandboxed iframe blocked Clipboard API; try execCommand fallback.
      }
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) return true;
      } catch {
        // Fall through to local MCP clipboard helper.
      }
      const res = await callTool("copy_to_clipboard", { text });
      return Boolean(res && res.copied === true);
    },
    [callTool],
  );

  const handleOpenInIde = async (fullPath: string, ideId: string): Promise<string> => {
    if (!selectedId) return "No session selected.";
    const res = await callTool("open_touched_file_in_ide", {
      conversation_id: selectedId,
      full_path: fullPath,
      ide: ideId,
    });
    if (res && res.opened === true) {
      return `Opened in ${typeof res.ideLabel === "string" ? res.ideLabel : "IDE"}.`;
    }
    return typeof res?.error === "string" ? res.error : "Could not open file in IDE.";
  };

  const handleAskAi = async (req: AskAiRequest) => {
    const args: Record<string, unknown> = { kind: req.kind };
    if (req.kind === "session") {
      args.conversation_id = req.conversationId;
    } else if (req.kind === "recommendation") {
      args.recommendation_id = req.recommendationId;
      if (req.workspace) args.workspace = req.workspace;
      if (req.conversationId) args.conversation_id = req.conversationId;
    } else if (req.workspace) {
      args.workspace = req.workspace;
    }

    const res = await callTool("build_ask_ai_prompt", args);
    if (res && isRecord(res.result)) {
      setAskAiModal(res.result as unknown as AskAiPromptResult);
    }
  };

  const handleStartChat = async (title: string, prompt: string): Promise<string> => {
    const app = appRef.current;
    if (app && canMessage) {
      try {
        const res = await app.request(
          {
            method: "ui/message",
            params: {
              role: "user",
              content: [{ type: "text", text: prompt }],
              _meta: { "com.google.antigravity/message": { target: "new" } },
            },
          },
          ToggleAuxPaneResultSchema,
        );
        if (!res.isError) {
          return "Started a new Antigravity analysis chat in this project.";
        }
      } catch {
        // Fall through to server-side ConversationService.
      }
    }
    const res = await callTool("start_analysis_chat", { title, prompt });
    if (res && res.started === true) {
      return "Started a new Antigravity analysis chat.";
    }
    return "Direct chat launch unavailable on this surface — use Copy Prompt and paste into a new chat.";
  };

  const handleDeleteCheckpoint = async (id: string) => {
    if (!id) return;
    await callTool("delete_checkpoint", { id });
    setCheckpointId("");
    await fetchImprovement(workspace, windowDays, "");
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <span className="brand">Session Analyzer</span>
          <div className="tab-group" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "sessions"}
              className={`tab-btn ${tab === "sessions" ? "active" : ""}`}
              onClick={() => setTab("sessions")}
            >
              Sessions
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "improvement"}
              className={`tab-btn ${tab === "improvement" ? "active" : ""}`}
              onClick={() => setTab("improvement")}
            >
              Improvement
            </button>
          </div>
        </div>
        <div className="row">
          {notice && (
            <button
              type="button"
              className="ghost"
              style={{ fontSize: 11, color: "var(--warn)", padding: "2px 6px" }}
              onClick={() => setNotice("")}
            >
              {notice}
            </button>
          )}
          <button
            type="button"
            className="ghost"
            onClick={() => {
              if (tab === "sessions") {
                void fetchSessions({
                  sortVal: sort,
                  wsVal: workspace,
                  srcVal: sourceFilter,
                  limVal: limit,
                });
                if (selectedId) void fetchDetail(selectedId);
              } else {
                void fetchImprovement(workspace, windowDays, checkpointId);
              }
            }}
          >
            Refresh
          </button>
        </div>
      </header>

      {tab === "sessions" ? (
        <SessionsView
          sessions={sessions}
          total={total}
          workspaces={workspaces}
          selectedId={selectedId}
          detail={detail}
          loadingDetail={loadingDetail}
          sort={sort}
          workspace={workspace}
          sourceFilter={sourceFilter}
          searchQuery={searchQuery}
          searchMode={searchMode}
          searchMatches={searchMatches}
          onSortChange={setSort}
          onWorkspaceChange={setWorkspace}
          onSourceChange={setSourceFilter}
          onSearchQueryChange={setSearchQuery}
          onSearchModeChange={setSearchMode}
          onSelectSession={(id) => void fetchDetail(id)}
          onLoadMore={() => setLimit((l) => Math.min(500, l + 40))}
          onFetchStepDetail={handleFetchStepDetail}
          onOpenFile={(p) => void handleOpenFile(p)}
          onCopyText={handleCopyText}
          onAskAi={(req) => void handleAskAi(req)}
        />
      ) : (
        <ImprovementView
          summary={improvement}
          loading={loadingImprovement}
          workspace={workspace}
          windowDays={windowDays}
          selectedCheckpointId={checkpointId}
          onWorkspaceChange={setWorkspace}
          onWindowDaysChange={setWindowDays}
          onSelectCheckpoint={setCheckpointId}
          onDeleteCheckpoint={handleDeleteCheckpoint}
          onJumpToSession={(cid) => {
            setTab("sessions");
            void fetchDetail(cid);
          }}
          onAskAi={(req) => void handleAskAi(req)}
        />
      )}

      {askAiModal && (
        <AskAiModal
          promptResult={askAiModal}
          canStartChat={canMessage}
          onCopyText={handleCopyText}
          onStartChat={handleStartChat}
          onClose={() => setAskAiModal(null)}
        />
      )}

      {filePreview && (
        <FilePreviewModal
          preview={filePreview}
          selectedIde={selectedIde}
          onSelectIde={setSelectedIde}
          onOpenInIde={handleOpenInIde}
          onCopyText={handleCopyText}
          onClose={() => setFilePreview(null)}
        />
      )}
    </div>
  );
}
