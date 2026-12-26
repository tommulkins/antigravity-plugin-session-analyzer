import { useState } from "react";
import type {
  AskAiRequest,
  SearchMatchItem,
  SearchMode,
  SessionDetail,
  SessionListItem,
  SessionSort,
  StepDetailPayload,
} from "../../shared/types.js";
import {
  fmtDate,
  fmtDateFull,
  fmtDur,
  fmtPct,
  fmtTokens,
  targetLabel,
  verifyBadge,
} from "../format.js";
import { Sparkline } from "./Sparkline.js";

interface SessionsViewProps {
  readonly sessions: readonly SessionListItem[];
  readonly total: number;
  readonly workspaces: readonly string[];
  readonly selectedId: string | null;
  readonly detail: SessionDetail | null;
  readonly loadingDetail: boolean;
  readonly sort: SessionSort;
  readonly workspace: string;
  readonly sourceFilter: "" | "desktop" | "cli";
  readonly searchQuery: string;
  readonly searchMode: SearchMode;
  readonly searchMatches: readonly SearchMatchItem[] | null;
  readonly onSortChange: (sort: SessionSort) => void;
  readonly onWorkspaceChange: (ws: string) => void;
  readonly onSourceChange: (src: "" | "desktop" | "cli") => void;
  readonly onSearchQueryChange: (q: string) => void;
  readonly onSearchModeChange: (m: SearchMode) => void;
  readonly onSelectSession: (id: string) => void;
  readonly onLoadMore: () => void;
  readonly onFetchStepDetail: (
    conversationId: string,
    stepIndex: number,
  ) => Promise<StepDetailPayload | null>;
  readonly onOpenFile: (path: string) => void;
  readonly onCopyText: (text: string) => Promise<boolean>;
  readonly onAskAi: (req: AskAiRequest) => void;
}

export function SessionsView(props: SessionsViewProps) {
  const {
    sessions,
    total,
    workspaces,
    selectedId,
    detail,
    loadingDetail,
    sort,
    workspace,
    sourceFilter,
    searchQuery,
    searchMode,
    searchMatches,
    onSortChange,
    onWorkspaceChange,
    onSourceChange,
    onSearchQueryChange,
    onSearchModeChange,
    onSelectSession,
    onLoadMore,
    onFetchStepDetail,
    onOpenFile,
    onCopyText,
    onAskAi,
  } = props;

  const [expandedSteps, setExpandedSteps] = useState<Record<number, StepDetailPayload | "loading">>(
    {},
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showVerifyInfo, setShowVerifyInfo] = useState(false);

  const handleToggleStep = async (conversationId: string, stepIndex: number) => {
    if (expandedSteps[stepIndex]) {
      const next = { ...expandedSteps };
      delete next[stepIndex];
      setExpandedSteps(next);
      return;
    }
    setExpandedSteps((prev) => ({ ...prev, [stepIndex]: "loading" }));
    const payload = await onFetchStepDetail(conversationId, stepIndex);
    setExpandedSteps((prev) => {
      if (!payload) {
        const next = { ...prev };
        delete next[stepIndex];
        return next;
      }
      return { ...prev, [stepIndex]: payload };
    });
  };

  const copyId = async (id: string) => {
    const ok = await onCopyText(id);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    }
  };

  return (
    <div className="main-body">
      <aside className="split-left">
        <div className="pane-controls">
          <div className="row">
            <input
              type="search"
              placeholder={searchMode === "content" ? "FTS message search…" : "Filter title or ID…"}
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              style={{ flex: 1, minWidth: 120 }}
            />
            <button
              type="button"
              className={searchMode === "content" ? "primary" : ""}
              onClick={() => onSearchModeChange(searchMode === "title" ? "content" : "title")}
              title="Toggle between title substring and FTS5 content search"
            >
              {searchMode === "content" ? "content" : "title"}
            </button>
          </div>
          <div className="row">
            <select
              aria-label="Workspace filter"
              value={workspace}
              onChange={(e) => onWorkspaceChange(e.target.value)}
              style={{ flex: 1, minWidth: 120 }}
            >
              <option value="">All workspaces</option>
              {workspaces.map((ws) => (
                <option key={ws} value={ws}>
                  {ws}
                </option>
              ))}
            </select>
            <select
              aria-label="Source filter"
              value={sourceFilter}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "" || v === "desktop" || v === "cli") onSourceChange(v);
              }}
            >
              <option value="">All</option>
              <option value="desktop">Desktop</option>
              <option value="cli">CLI</option>
            </select>
          </div>
          <div className="row-between">
            <div className="row">
              {(["recent", "worst", "unverified"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={sort === s ? "primary" : "ghost"}
                  onClick={() => onSortChange(s)}
                  title={
                    s === "unverified"
                      ? "Sort by sessions with file edits that lack a passing test/lint/typecheck/build run"
                      : s === "worst"
                        ? "Sort by most failed tool calls"
                        : "Sort by most recently modified"
                  }
                >
                  {s}
                </button>
              ))}
            </div>
            <span style={{ fontSize: 11, color: "var(--fg-3)" }}>{total} sessions</span>
          </div>
        </div>

        <div className="session-list">
          {searchMatches !== null ? (
            searchMatches.length === 0 ? (
              <div className="empty-state">No matching sessions.</div>
            ) : (
              searchMatches.map((m) => (
                <button
                  key={m.conversationId}
                  type="button"
                  className={`session-item ${selectedId === m.conversationId ? "selected" : ""}`}
                  onClick={() => {
                    setExpandedSteps({});
                    onSelectSession(m.conversationId);
                  }}
                >
                  <div className="session-item-header">
                    <div className="session-title">{m.title}</div>
                    <span className="session-date" title={fmtDateFull(m.lastModifiedTime)}>
                      {fmtDate(m.lastModifiedTime)}
                    </span>
                  </div>
                  <div className="session-meta">
                    <span>{m.workspaceLabel}</span>
                    {m.failedCallCount > 0 && (
                      <span className="pill danger">{m.failedCallCount} failed</span>
                    )}
                  </div>
                  {m.snippet && (
                    <div
                      style={{
                        fontSize: 11,
                        color: "var(--fg-2)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                      }}
                    >
                      {m.snippet}
                    </div>
                  )}
                </button>
              ))
            )
          ) : (
            <>
              {sessions.map((s) => {
                const vb = verifyBadge(s.verificationStatus);
                return (
                  <button
                    key={s.conversationId}
                    type="button"
                    className={`session-item ${selectedId === s.conversationId ? "selected" : ""}`}
                    onClick={() => {
                      setExpandedSteps({});
                      onSelectSession(s.conversationId);
                    }}
                  >
                    <div className="session-item-header">
                      <div className="session-title">{s.title}</div>
                      <span className="session-date" title={fmtDateFull(s.lastModifiedTime)}>
                        {fmtDate(s.lastModifiedTime)}
                      </span>
                    </div>
                    <div className="session-meta">
                      <span>{s.workspaceLabel}</span>
                      <span>{s.toolCallCount} calls</span>
                      {s.failedCallCount > 0 && (
                        <span className="pill danger">{s.failedCallCount} failed</span>
                      )}
                      {s.verificationStatus !== "no_edits" && (
                        <span className={`pill ${vb.cls}`} title={vb.description}>
                          {vb.label}
                        </span>
                      )}
                      {s.learnedInSession && (
                        <span
                          className="pill info"
                          title="Invoked /learn or updated rules/skills/AGENTS.md in this session"
                        >
                          learned
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
              {sessions.length < total && (
                <div style={{ padding: 10, textAlign: "center" }}>
                  <button type="button" onClick={onLoadMore}>
                    Load more ({sessions.length} / {total})
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </aside>

      <main className="split-right">
        {loadingDetail && <div className="empty-state">Loading session telemetry…</div>}
        {!loadingDetail && !detail && (
          <div className="empty-state">
            Select a session on the left to inspect tool calls, verification status, cache resets,
            and improvement guidance.
          </div>
        )}
        {!loadingDetail && detail && (
          <>
            <div className="row-between">
              <div style={{ minWidth: 0 }}>
                <h2 style={{ margin: 0, fontSize: 18 }}>{detail.title}</h2>
                <div className="session-meta" style={{ marginTop: 4 }}>
                  <span
                    className="pill neutral"
                    title={
                      detail.startedAt && detail.lastModifiedTime
                        ? `Started: ${fmtDateFull(detail.startedAt)} · Updated: ${fmtDateFull(detail.lastModifiedTime)}`
                        : fmtDateFull(detail.lastModifiedTime || detail.startedAt)
                    }
                  >
                    {fmtDate(detail.lastModifiedTime || detail.startedAt)}
                  </span>
                  <span className="pill neutral">{detail.workspaceLabel}</span>
                  <span className="pill neutral">{detail.source}</span>
                  {detail.learnedInSession && (
                    <span
                      className="pill info"
                      title="Invoked /learn or updated rules/skills/AGENTS.md — friction prior to that step is suppressed unless it recurred afterward"
                    >
                      learned
                    </span>
                  )}
                  {detail.models.map((m) => (
                    <span key={m} className="pill info">
                      {m}
                    </span>
                  ))}
                  <button
                    type="button"
                    className="ghost mono"
                    style={{ padding: "1px 6px", fontSize: 11 }}
                    onClick={() => copyId(detail.conversationId)}
                    title="Copy conversation ID"
                  >
                    {copiedId === detail.conversationId ? "Copied ID" : detail.conversationId}
                  </button>
                </div>
              </div>
              <button
                type="button"
                className="primary"
                onClick={() => onAskAi({ kind: "session", conversationId: detail.conversationId })}
              >
                Ask AI
              </button>
            </div>

            {detail.origin && (
              <div style={{ marginTop: 8, fontSize: 12, color: "var(--fg-2)" }}>
                Spawned by:{" "}
                <button
                  type="button"
                  className="ghost"
                  style={{ color: "var(--accent)", padding: "1px 4px" }}
                  onClick={() => {
                    setExpandedSteps({});
                    onSelectSession(detail.origin?.conversationId ?? "");
                  }}
                >
                  {detail.origin.title}
                </button>
              </div>
            )}

            {detail.about && (
              <div className="card" style={{ marginTop: 10, fontSize: 12, color: "var(--fg-2)" }}>
                {detail.about}
              </div>
            )}

            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">Tokens (In / Cache / Out)</div>
                <div className="kpi-val">
                  {fmtTokens(detail.inputTokens)} / {fmtTokens(detail.cacheReadTokens)} /{" "}
                  {fmtTokens(detail.outputTokens)}
                </div>
                <div className="kpi-sub">Exact logged tokens</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Cache Hit Rate</div>
                <div className="kpi-val">{fmtPct(detail.cacheHitRate)}</div>
                <div className="kpi-sub">
                  Peer median: {fmtPct(detail.peerBaseline.cacheHitRateMedian)}
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Tool Failures</div>
                <div
                  className="kpi-val"
                  style={{ color: detail.failedCallCount > 0 ? "var(--danger)" : "var(--ok)" }}
                >
                  {detail.failedCallCount} / {detail.toolCallCount}
                </div>
                <div className="kpi-sub">
                  {detail.benignNonzeroCount} benign · {detail.unrecordedExitCount} unrecorded
                </div>
              </div>
              <div className="kpi-card" title={verifyBadge(detail.verificationStatus).description}>
                <div className="row-between">
                  <div className="kpi-label">Verification</div>
                  <button
                    type="button"
                    className="ghost"
                    style={{
                      padding: "0 5px",
                      fontSize: 11,
                      lineHeight: "16px",
                      borderRadius: 999,
                      border: "1px solid var(--border-1)",
                    }}
                    onClick={() => setShowVerifyInfo((v) => !v)}
                    aria-expanded={showVerifyInfo}
                    title="Explain verification statuses and show verify runs"
                  >
                    ?
                  </button>
                </div>
                <div className="kpi-val">
                  <span
                    className={`pill ${verifyBadge(detail.verificationStatus).cls}`}
                    title={verifyBadge(detail.verificationStatus).description}
                  >
                    {verifyBadge(detail.verificationStatus).label}
                  </span>
                </div>
                <div className="kpi-sub">
                  {detail.writeCount} writes · {detail.verifyEvents.length} verify runs
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Duration / Steps</div>
                <div className="kpi-val">{fmtDur(detail.durationSeconds)}</div>
                <div className="kpi-sub">
                  {detail.stepCount} steps · {detail.userTurnCount} user turns
                </div>
              </div>
            </div>

            {showVerifyInfo && (
              <div className="card" style={{ marginTop: 10, fontSize: 12 }}>
                <div className="row-between" style={{ marginBottom: 6 }}>
                  <strong>What Verification Means</strong>
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: "1px 6px", fontSize: 11 }}
                    onClick={() => setShowVerifyInfo(false)}
                  >
                    Hide
                  </button>
                </div>
                <div style={{ display: "grid", gap: 4, color: "var(--fg-2)" }}>
                  {(["verified", "unverified", "failed", "no_edits"] as const).map((st) => {
                    const b = verifyBadge(st);
                    return (
                      <div key={st} className="row" style={{ alignItems: "baseline" }}>
                        <span className={`pill ${b.cls}`} style={{ flexShrink: 0 }}>
                          {b.label}
                        </span>
                        <span>{b.description}</span>
                      </div>
                    );
                  })}
                </div>
                {detail.verifyEvents.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        color: "var(--fg-2)",
                        marginBottom: 4,
                      }}
                    >
                      Detected Verify Runs ({detail.verifyEvents.length})
                    </div>
                    {detail.verifyEvents.map((ev) => (
                      <div
                        key={`${ev.stepIndex}-${ev.command}`}
                        className="row"
                        style={{ marginBottom: 3, fontSize: 11 }}
                      >
                        <span
                          className={`pill ${ev.passed === true ? "ok" : ev.passed === false ? "danger" : "neutral"}`}
                        >
                          {ev.passed === true
                            ? "pass"
                            : ev.passed === false
                              ? `exit ${ev.exitCode ?? "?"}`
                              : "unrecorded"}
                        </span>
                        <span className="pill info">{ev.kind}</span>
                        <span className="mono">{ev.command}</span>
                        <span style={{ color: "var(--fg-3)" }}>step #{ev.stepIndex}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {detail.recommendations.length > 0 && (
              <section className="section">
                <h3 className="section-title">Improvement Guidance</h3>
                {detail.recommendations.map((rec) => (
                  <div key={rec.id} className="card">
                    <div className="row-between">
                      <div className="row">
                        <span
                          className={`pill ${rec.severity === "high" ? "danger" : rec.severity === "medium" ? "warn" : "neutral"}`}
                        >
                          {rec.severity}
                        </span>
                        <span className="pill info">{targetLabel(rec.target)}</span>
                        <strong>{rec.title}</strong>
                      </div>
                      <button
                        type="button"
                        className="primary"
                        onClick={() =>
                          onAskAi({
                            kind: "recommendation",
                            recommendationId: rec.id,
                            conversationId: detail.conversationId,
                          })
                        }
                      >
                        Ask AI
                      </button>
                    </div>
                    <div style={{ marginTop: 6, fontSize: 12, color: "var(--fg-2)" }}>
                      {rec.summary}
                    </div>
                    {rec.evidence.length > 0 && (
                      <div
                        style={{
                          marginTop: 6,
                          display: "grid",
                          gap: 2,
                          fontSize: 11,
                          color: "var(--fg-2)",
                        }}
                      >
                        {rec.evidence.slice(0, 3).map((ev) => (
                          <div key={`${ev.conversationId}-${ev.detail}`} className="mono">
                            • {ev.detail}
                          </div>
                        ))}
                      </div>
                    )}
                    <div
                      className="mono"
                      style={{ marginTop: 6, fontSize: 11, color: "var(--fg-3)" }}
                    >
                      Target: {rec.suggestedFile}
                    </div>
                  </div>
                ))}
              </section>
            )}

            {detail.failedCalls.length > 0 && (
              <section className="section">
                <h3 className="section-title">
                  Failed Tool Calls ({detail.failedCalls.length}) — click to inspect full step
                </h3>
                {detail.failedCalls.map((f) => {
                  const exp = expandedSteps[f.stepIndex];
                  return (
                    <div key={`${f.stepIndex}-${f.toolName}`} className="card">
                      <button
                        type="button"
                        className="row-between ghost"
                        style={{ width: "100%", padding: 0, textAlign: "left" }}
                        onClick={() => handleToggleStep(detail.conversationId, f.stepIndex)}
                      >
                        <div className="row">
                          <span className="pill danger">{f.cause}</span>
                          <span className="mono">{f.argsPreview}</span>
                        </div>
                        <span style={{ fontSize: 11, color: "var(--fg-3)" }}>
                          step #{f.stepIndex} {exp ? "▾" : "▸"}
                        </span>
                      </button>
                      <div style={{ marginTop: 4, fontSize: 12, color: "var(--danger)" }}>
                        {f.shortError}
                      </div>
                      {exp === "loading" && (
                        <div className="kpi-sub">Loading untruncated step detail…</div>
                      )}
                      {exp && exp !== "loading" && (
                        <div>
                          <div className="kpi-sub" style={{ marginTop: 6 }}>
                            Arguments (
                            {exp.fromFullTranscript ? "transcript_full.jsonl" : "compact"}
                            ):
                          </div>
                          <div className="code-block">{exp.argsJson}</div>
                          {exp.errorText && (
                            <>
                              <div className="kpi-sub" style={{ marginTop: 6 }}>
                                Error:
                              </div>
                              <div className="code-block">{exp.errorText}</div>
                            </>
                          )}
                          {exp.outputTail && (
                            <>
                              <div className="kpi-sub" style={{ marginTop: 6 }}>
                                Output tail (ANSI-stripped & secret-redacted):
                              </div>
                              <div className="code-block">{exp.outputTail}</div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            )}

            {detail.repeatedCalls.length > 0 && (
              <section className="section">
                <h3 className="section-title">Repeated Identical Calls (≥3×)</h3>
                <div className="card">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Tool</th>
                        <th>Arguments</th>
                        <th className="num">Calls</th>
                        <th className="num">Failed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.repeatedCalls.map((r) => (
                        <tr key={`${r.toolName}-${r.argsPreview}`}>
                          <td className="mono">{r.toolName}</td>
                          <td className="mono">{r.argsPreview}</td>
                          <td className="num">{r.count}</td>
                          <td className="num">{r.failed}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            <section className="section">
              <h3 className="section-title">Context Growth</h3>
              <Sparkline
                points={detail.contextSeries}
                biggestJump={detail.biggestContextJump}
                deepestReasoning={detail.deepestReasoningTurn}
                cacheResetEvents={detail.cacheResetEvents}
              />
            </section>

            {detail.cacheResetEvents.length > 0 && (
              <section className="section">
                <h3 className="section-title">
                  Cache-Reset & Compaction Events ({detail.cacheResetEvents.length})
                </h3>
                <div className="card">
                  {detail.cacheResetEvents.map((ev) => (
                    <div
                      key={`${ev.stepIndex}-${ev.kind}`}
                      className="row"
                      style={{ marginBottom: 4 }}
                    >
                      <span className="pill warn">{ev.kind}</span>
                      <span className="mono">step #{ev.stepIndex}</span>
                      <span style={{ fontSize: 12, color: "var(--fg-2)" }}>{ev.summary}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {detail.toolBreakdown.length > 0 && (
              <section className="section">
                <h3 className="section-title">Tool Calls</h3>
                <div className="card">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Tool</th>
                        <th className="num">Calls</th>
                        <th className="num">Failed</th>
                        <th className="num">~Result Tokens</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.toolBreakdown.map((t) => (
                        <tr key={t.name}>
                          <td className="mono">{t.name}</td>
                          <td className="num">{t.count}</td>
                          <td
                            className="num"
                            style={{ color: t.failed > 0 ? "var(--danger)" : undefined }}
                          >
                            {t.failed}
                          </td>
                          <td className="num">{fmtTokens(t.estResultTokens)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {detail.filesTouched.length > 0 && (
              <section className="section">
                <h3 className="section-title">Files Touched ({detail.filesTouched.length})</h3>
                <div className="card">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>File</th>
                        <th className="num">Reads</th>
                        <th className="num">Writes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.filesTouched.map((f) => (
                        <tr key={f.fullPath ?? f.path}>
                          <td>
                            <button
                              type="button"
                              className="ghost mono"
                              style={{
                                padding: "1px 4px",
                                color: f.writes > 0 ? "var(--warn)" : "var(--fg-1)",
                              }}
                              onClick={() => onOpenFile(f.fullPath ?? f.path)}
                              title={
                                f.fullPath
                                  ? `Open ${f.fullPath} in side pane`
                                  : "Relative path without workspace root"
                              }
                            >
                              {f.path}
                            </button>
                          </td>
                          <td className="num">{f.reads}</td>
                          <td className="num">{f.writes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {detail.subagents.length > 0 && (
              <section className="section">
                <h3 className="section-title">Subagents ({detail.subagents.length})</h3>
                <div className="card">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Subagent</th>
                        <th>Date</th>
                        <th className="num">Calls</th>
                        <th className="num">Failed</th>
                        <th className="num">Tokens (In/Out)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.subagents.map((sa) => (
                        <tr key={sa.conversationId}>
                          <td>
                            <button
                              type="button"
                              className="ghost"
                              style={{ color: "var(--accent)", padding: "1px 4px" }}
                              onClick={() => {
                                setExpandedSteps({});
                                onSelectSession(sa.conversationId);
                              }}
                            >
                              {sa.title || sa.agentName}
                            </button>
                          </td>
                          <td
                            style={{ color: "var(--fg-2)", whiteSpace: "nowrap" }}
                            title={fmtDateFull(sa.lastModifiedTime)}
                          >
                            {fmtDate(sa.lastModifiedTime)}
                          </td>
                          <td className="num">{sa.toolCallCount}</td>
                          <td className="num">{sa.failedCallCount}</td>
                          <td className="num">
                            {fmtTokens(sa.inputTokens)} / {fmtTokens(sa.outputTokens)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
