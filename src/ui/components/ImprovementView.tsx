import { useState } from "react";
import type { AskAiRequest, ImprovementSummary, ImprovementTarget } from "../../shared/types.js";
import { fmtDate, fmtDeltaPct, fmtPct, targetLabel } from "../format.js";

type ImprovementSubTab = "recommendations" | "tools" | "checkpoints";

interface ImprovementViewProps {
  readonly summary: ImprovementSummary | null;
  readonly loading: boolean;
  readonly workspace: string;
  readonly windowDays: number;
  readonly selectedCheckpointId: string;
  readonly onWorkspaceChange: (ws: string) => void;
  readonly onWindowDaysChange: (days: number) => void;
  readonly onSelectCheckpoint: (id: string) => void;
  readonly onDeleteCheckpoint: (id: string) => Promise<void>;
  readonly onJumpToSession: (conversationId: string) => void;
  readonly onAskAi: (req: AskAiRequest) => void;
}

export function ImprovementView(props: ImprovementViewProps) {
  const {
    summary,
    loading,
    workspace,
    windowDays,
    selectedCheckpointId,
    onWorkspaceChange,
    onWindowDaysChange,
    onSelectCheckpoint,
    onDeleteCheckpoint,
    onJumpToSession,
    onAskAi,
  } = props;

  const [subTab, setSubTab] = useState<ImprovementSubTab>("recommendations");
  const [targetFilter, setTargetFilter] = useState<ImprovementTarget | "all">("all");
  const [expandedEvidence, setExpandedEvidence] = useState<Record<string, boolean>>({});

  if (loading && !summary) {
    return <div className="empty-state">Aggregating workspace improvement metrics…</div>;
  }

  if (!summary) {
    return <div className="empty-state">No improvement telemetry loaded yet.</div>;
  }

  const cur = summary.currentWindow;
  const prev = summary.previousWindow;
  const failDelta = fmtDeltaPct(cur.toolFailureRate, prev.toolFailureRate, true);
  const cacheDelta = fmtDeltaPct(cur.cacheHitRate, prev.cacheHitRate, false);
  const verifyDelta = fmtDeltaPct(cur.verifiedSessionRate, prev.verifiedSessionRate, false);

  const presentTargets = (
    ["antigravity_rule", "project_rule", "lint_gate", "verification_gap"] as const
  ).filter((t) => summary.recommendations.some((r) => r.target === t));

  const effectiveFilter =
    targetFilter === "all" || presentTargets.includes(targetFilter) ? targetFilter : "all";

  const filteredRecs =
    effectiveFilter === "all"
      ? summary.recommendations
      : summary.recommendations.filter((r) => r.target === effectiveFilter);

  const toggleEvidence = (id: string) => {
    setExpandedEvidence((prevMap) => ({ ...prevMap, [id]: !prevMap[id] }));
  };

  return (
    <div className="improvement-page">
      <div className="row-between">
        <div className="row">
          <select
            aria-label="Improvement workspace scope"
            value={workspace}
            onChange={(e) => onWorkspaceChange(e.target.value)}
          >
            <option value="">All workspaces</option>
            {summary.workspaces.map((ws) => (
              <option key={ws} value={ws}>
                {ws}
              </option>
            ))}
          </select>
          <select
            aria-label="Rolling window days"
            value={windowDays}
            onChange={(e) => onWindowDaysChange(Number(e.target.value))}
          >
            <option value={7}>Last 7d vs prior 7d</option>
            <option value={14}>Last 14d vs prior 14d</option>
            <option value={30}>Last 30d vs prior 30d</option>
          </select>
        </div>
        <button
          type="button"
          className="primary"
          onClick={() =>
            onAskAi(workspace ? { kind: "workspace", workspace } : { kind: "workspace" })
          }
        >
          Ask AI: Review
        </button>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Tool Failure Rate</div>
          <div className="kpi-val">{fmtPct(cur.toolFailureRate)}</div>
          <div className="kpi-sub">
            <span className={`pill ${failDelta.tone}`}>{failDelta.text}</span>
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Cache Hit Rate</div>
          <div className="kpi-val">{fmtPct(cur.cacheHitRate)}</div>
          <div className="kpi-sub">
            <span className={`pill ${cacheDelta.tone}`}>{cacheDelta.text}</span>
          </div>
        </div>
        <div
          className="kpi-card"
          title="Percentage of sessions with file edits where a test, lint, typecheck, or build command passed (exit 0) after the last edit."
        >
          <div className="kpi-label">Verified Edits</div>
          <div className="kpi-val">{fmtPct(cur.verifiedSessionRate)}</div>
          <div className="kpi-sub">
            <span className={`pill ${verifyDelta.tone}`}>{verifyDelta.text}</span>
          </div>
        </div>
        <div
          className="kpi-card"
          title="Sessions analyzed in this window, plus unverified edit sessions and prompt cache resets."
        >
          <div className="kpi-label">Sessions ({cur.label})</div>
          <div className="kpi-val">{cur.sessionCount}</div>
          <div className="kpi-sub">
            {cur.unverifiedSessionCount} unverified · {cur.cacheResetCount} cache resets
          </div>
        </div>
      </div>

      {summary.posture?.exists && (
        <div className="posture-strip">
          <span className="posture-label">Repo posture:</span>
          <span className={`pill ${summary.posture.hasAgentsMd ? "ok" : "danger"}`}>
            AGENTS.md {summary.posture.hasAgentsMd ? "✓" : "missing"}
          </span>
          <span className={`pill ${summary.posture.hasReviewMd ? "ok" : "warn"}`}>
            REVIEW.md {summary.posture.hasReviewMd ? "✓" : "missing"}
          </span>
          <span className={`pill ${summary.posture.hasCiWorkflows ? "ok" : "warn"}`}>
            CI {summary.posture.hasCiWorkflows ? "✓" : "missing"}
          </span>
          <span className={`pill ${summary.posture.hasLinterConfig ? "ok" : "danger"}`}>
            Linter {summary.posture.hasLinterConfig ? "✓" : "missing"}
          </span>
          <span className={`pill ${summary.posture.hasTypecheckConfig ? "ok" : "warn"}`}>
            Types {summary.posture.hasTypecheckConfig ? "✓" : "missing"}
          </span>
          <span className={`pill ${summary.posture.hasTestConfig ? "ok" : "danger"}`}>
            Tests {summary.posture.hasTestConfig ? "✓" : "missing"}
          </span>
        </div>
      )}

      <div className="subtab-bar" role="tablist" aria-label="Improvement views">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "recommendations"}
          className={`subtab-btn ${subTab === "recommendations" ? "active" : ""}`}
          onClick={() => setSubTab("recommendations")}
        >
          What to Fix
          <span className="subtab-count">{summary.recommendations.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "tools"}
          className={`subtab-btn ${subTab === "tools" ? "active" : ""}`}
          onClick={() => setSubTab("tools")}
        >
          Failing Tools
          <span className="subtab-count">{summary.topFailingTools.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "checkpoints"}
          className={`subtab-btn ${subTab === "checkpoints" ? "active" : ""}`}
          onClick={() => setSubTab("checkpoints")}
        >
          Checkpoints
          <span className="subtab-count">{summary.checkpoints.length}</span>
        </button>
      </div>

      {subTab === "recommendations" && (
        <section style={{ marginTop: 12 }}>
          {presentTargets.length > 1 && (
            <div className="row" style={{ marginBottom: 10 }}>
              <button
                type="button"
                className={effectiveFilter === "all" ? "primary" : "ghost"}
                onClick={() => setTargetFilter("all")}
              >
                All ({summary.recommendations.length})
              </button>
              {presentTargets.map((t) => {
                const count = summary.recommendations.filter((r) => r.target === t).length;
                return (
                  <button
                    key={t}
                    type="button"
                    className={effectiveFilter === t ? "primary" : "ghost"}
                    onClick={() => setTargetFilter(t)}
                  >
                    {targetLabel(t)} ({count})
                  </button>
                );
              })}
            </div>
          )}

          {filteredRecs.length === 0 ? (
            <div className="card empty-state" style={{ padding: "24px 16px" }}>
              No recurring friction detected in this scope.
            </div>
          ) : (
            filteredRecs.map((rec) => {
              const isOpen = Boolean(expandedEvidence[rec.id]);
              return (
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
                      <span style={{ fontSize: 11, color: "var(--fg-3)" }}>{rec.occurrences}×</span>
                    </div>
                    <button
                      type="button"
                      className="primary"
                      onClick={() =>
                        onAskAi({
                          kind: "recommendation",
                          recommendationId: rec.id,
                          ...(workspace ? { workspace } : {}),
                        })
                      }
                    >
                      Ask AI
                    </button>
                  </div>

                  <div style={{ marginTop: 6, fontSize: 12, color: "var(--fg-2)" }}>
                    {rec.summary}
                  </div>

                  <div className="row-between" style={{ marginTop: 8 }}>
                    <span className="mono" style={{ fontSize: 11, color: "var(--fg-3)" }}>
                      Target: {rec.suggestedFile}
                    </span>
                    {rec.evidence.length > 0 && (
                      <button
                        type="button"
                        className="ghost"
                        style={{ fontSize: 11, padding: "2px 6px" }}
                        onClick={() => toggleEvidence(rec.id)}
                        aria-expanded={isOpen}
                      >
                        {isOpen
                          ? "Hide evidence ▾"
                          : `Show ${rec.evidence.length} session${rec.evidence.length === 1 ? "" : "s"} ▸`}
                      </button>
                    )}
                  </div>

                  {isOpen && rec.evidence.length > 0 && (
                    <div
                      style={{
                        marginTop: 8,
                        paddingTop: 8,
                        borderTop: "1px solid var(--border-2)",
                        display: "grid",
                        gap: 4,
                      }}
                    >
                      {rec.evidence.map((ev) => (
                        <div key={`${ev.conversationId}-${ev.detail}`} style={{ fontSize: 11 }}>
                          <button
                            type="button"
                            className="ghost"
                            style={{ color: "var(--accent)", padding: "1px 4px", fontSize: 11 }}
                            onClick={() => onJumpToSession(ev.conversationId)}
                          >
                            {ev.title}
                          </button>{" "}
                          <span style={{ color: "var(--fg-2)" }}>— {ev.detail}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </section>
      )}

      {subTab === "tools" && (
        <section style={{ marginTop: 12 }}>
          {summary.topFailingTools.length === 0 ? (
            <div className="card empty-state" style={{ padding: "24px 16px" }}>
              No failing tool calls recorded in recent sessions.
            </div>
          ) : (
            <div className="card">
              <table className="table">
                <thead>
                  <tr>
                    <th>Tool</th>
                    <th className="num">Failed</th>
                    <th className="num">Total</th>
                    <th className="num">Failure Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.topFailingTools.map((t) => (
                    <tr key={t.name}>
                      <td className="mono">{t.name}</td>
                      <td className="num" style={{ color: "var(--danger)" }}>
                        {t.failed}
                      </td>
                      <td className="num">{t.total}</td>
                      <td className="num">{Math.round(t.rate * 100)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {subTab === "checkpoints" && (
        <section style={{ marginTop: 12 }}>
          <div className="card">
            {summary.checkpoints.length === 0 ? (
              <div className="empty-state" style={{ padding: "20px 12px" }}>
                <div style={{ marginBottom: 4, color: "var(--fg-1)", fontWeight: 600 }}>
                  No checkpoints recorded yet
                </div>
                <div style={{ fontSize: 12 }}>
                  Checkpoints are recorded automatically by the agent via{" "}
                  <span className="mono">create_checkpoint</span> whenever you apply a rule, lint
                  gate, or test change through <strong>Ask AI</strong>.
                </div>
              </div>
            ) : (
              <>
                <div className="row-between" style={{ marginBottom: 10 }}>
                  <div className="row">
                    <select
                      aria-label="Active checkpoint"
                      value={selectedCheckpointId || summary.activeCheckpoint?.id || ""}
                      onChange={(e) => onSelectCheckpoint(e.target.value)}
                    >
                      {summary.checkpoints.map((cp) => (
                        <option key={cp.id} value={cp.id}>
                          {cp.label} ({fmtDate(cp.createdAt)})
                        </option>
                      ))}
                    </select>
                    {summary.activeCheckpoint && (
                      <span className="pill info">
                        {targetLabel(summary.activeCheckpoint.category)}
                      </span>
                    )}
                  </div>
                  {summary.activeCheckpoint && (
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => void onDeleteCheckpoint(summary.activeCheckpoint?.id ?? "")}
                    >
                      Delete
                    </button>
                  )}
                </div>

                {summary.beforeCheckpoint && summary.afterCheckpoint && (
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Window</th>
                        <th className="num">Sessions</th>
                        <th className="num">Tool Failure %</th>
                        <th className="num">Cache Hit %</th>
                        <th className="num">Verified Edits %</th>
                        <th className="num">Cache Resets</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[summary.beforeCheckpoint, summary.afterCheckpoint].map((w) => (
                        <tr key={w.label}>
                          <td>{w.label}</td>
                          <td className="num">{w.sessionCount}</td>
                          <td className="num">{fmtPct(w.toolFailureRate)}</td>
                          <td className="num">{fmtPct(w.cacheHitRate)}</td>
                          <td className="num">{fmtPct(w.verifiedSessionRate)}</td>
                          <td className="num">{w.cacheResetCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
