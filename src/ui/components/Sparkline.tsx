import { useEffect, useRef, useState } from "react";
import type { CacheResetEvent, ContextPoint } from "../../shared/types.js";
import { fmtTokens } from "../format.js";

interface SparklineProps {
  readonly points: readonly ContextPoint[];
  readonly biggestJump: ContextPoint | null;
  readonly deepestReasoning: ContextPoint | null;
  readonly cacheResetEvents?: readonly CacheResetEvent[];
}

export interface SparklineLayout {
  readonly width: number;
  readonly padLeft: number;
  readonly padRight: number;
  readonly padTop: number;
  readonly baselineY: number;
}

export function resolveHoveredIndex(
  svgX: number,
  svgY: number,
  layout: SparklineLayout,
  pointCount: number,
): number | null {
  if (pointCount < 2) return null;
  const plotRight = layout.width - layout.padRight;
  const plotW = plotRight - layout.padLeft;
  if (plotW <= 0) return null;
  const hitMargin = 6;
  if (
    svgX < layout.padLeft - hitMargin ||
    svgX > plotRight + hitMargin ||
    svgY < layout.padTop - hitMargin ||
    svgY > layout.baselineY + hitMargin
  ) {
    return null;
  }
  const clamped = Math.max(layout.padLeft, Math.min(plotRight, svgX));
  const ratio = (clamped - layout.padLeft) / plotW;
  const idx = Math.round(ratio * (pointCount - 1));
  return Math.max(0, Math.min(pointCount - 1, idx));
}

export function Sparkline({
  points,
  biggestJump,
  deepestReasoning,
  cacheResetEvents = [],
}: SparklineProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(640);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = (w: number) => {
      const next = Math.max(240, Math.round(w));
      setContainerWidth((prev) => (prev === next ? prev : next));
    };
    update(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) update(entry.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (points.length < 2) {
    return (
      <div className="card kpi-sub">
        Not enough model turns to chart context growth ({points.length} turn
        {points.length === 1 ? "" : "s"}).
      </div>
    );
  }

  const width = containerWidth;
  const height = 148;
  const padLeft = 46;
  const padRight = 14;
  const padTop = 12;
  const padBottom = 22;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const first = points[0];
  const last = points[points.length - 1];
  const maxVal = Math.max(...points.map((p) => p.totalInputTokens), 1);
  const peakPoint = points.reduce(
    (best, p) => (p.totalInputTokens > best.totalInputTokens ? p : best),
    points[0] as ContextPoint,
  );

  const coords = points.map((p, idx) => {
    const x = padLeft + (idx / (points.length - 1)) * plotW;
    const y = padTop + plotH - (p.totalInputTokens / maxVal) * plotH;
    return { x, y, idx, p };
  });

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const baselineY = padTop + plotH;
  const areaPath =
    `M ${coords[0]?.x.toFixed(1) ?? padLeft} ${baselineY.toFixed(1)} ` +
    coords.map((c) => `L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(" ") +
    ` L ${coords[coords.length - 1]?.x.toFixed(1) ?? width - padRight} ${baselineY.toFixed(1)} Z`;

  // Map cache-reset events onto nearest turn coordinate so drops are visibly annotated.
  const resetMarkers = cacheResetEvents
    .map((ev) => {
      let nearest = coords[0];
      let bestDist = Number.POSITIVE_INFINITY;
      for (const c of coords) {
        const d = Math.abs(c.p.stepIndex - ev.stepIndex);
        if (d < bestDist) {
          bestDist = d;
          nearest = c;
        }
      }
      return nearest ? { ev, x: nearest.x } : null;
    })
    .filter((m): m is { ev: CacheResetEvent; x: number } => m !== null);

  const active = hoveredIdx !== null ? (coords[hoveredIdx] ?? null) : null;
  const growthDelta = first && last ? last.totalInputTokens - first.totalInputTokens : 0;

  const yTicks = [
    { val: maxVal, y: padTop },
    { val: Math.round(maxVal / 2), y: padTop + plotH / 2 },
    { val: 0, y: baselineY },
  ];

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = e.currentTarget;
    let svgX: number;
    let svgY: number;
    const ctm = typeof svg.getScreenCTM === "function" ? svg.getScreenCTM() : null;
    if (ctm) {
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const local = pt.matrixTransform(ctm.inverse());
      svgX = local.x;
      svgY = local.y;
    } else {
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      svgX = ((e.clientX - rect.left) / rect.width) * width;
      svgY = ((e.clientY - rect.top) / rect.height) * height;
    }
    setHoveredIdx(
      resolveHoveredIndex(
        svgX,
        svgY,
        { width, padLeft, padRight, padTop, baselineY },
        points.length,
      ),
    );
  };

  return (
    <div className="card">
      <div className="row-between" style={{ marginBottom: 6, fontSize: 11, color: "var(--fg-2)" }}>
        <div className="row" style={{ gap: 10 }}>
          <span>
            Start: <strong className="mono">{fmtTokens(first?.totalInputTokens ?? 0)}</strong>
          </span>
          <span>
            Peak: <strong className="mono">{fmtTokens(peakPoint.totalInputTokens)}</strong>
          </span>
          <span>
            Final: <strong className="mono">{fmtTokens(last?.totalInputTokens ?? 0)}</strong>
          </span>
          <span className="mono" style={{ color: growthDelta >= 0 ? "var(--fg-2)" : "var(--ok)" }}>
            ({growthDelta >= 0 ? "+" : ""}
            {fmtTokens(growthDelta)} over {points.length} turns)
          </span>
        </div>
        <span style={{ color: "var(--fg-3)" }}>Hover to inspect turns</span>
      </div>

      <div ref={containerRef} style={{ width: "100%" }}>
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          style={{ width: "100%", height: `${height}px`, display: "block" }}
          role="img"
          aria-label="Context token growth across turns"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoveredIdx(null)}
        >
          {yTicks.map((t) => (
            <g key={t.val}>
              <line
                x1={padLeft}
                y1={t.y}
                x2={width - padRight}
                y2={t.y}
                stroke="var(--border-2)"
                strokeDasharray={t.val === 0 ? undefined : "3 3"}
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={t.y + 3}
                textAnchor="end"
                fill="var(--fg-3)"
                fontSize="10"
                fontFamily="var(--font-mono)"
              >
                {fmtTokens(t.val)}
              </text>
            </g>
          ))}

          {resetMarkers.map((m) => (
            <g key={`${m.ev.stepIndex}-${m.ev.kind}`}>
              <line
                x1={m.x}
                y1={padTop}
                x2={m.x}
                y2={baselineY}
                stroke="var(--warn)"
                strokeDasharray="3 3"
                strokeWidth="1"
                opacity="0.7"
              />
            </g>
          ))}

          <path d={areaPath} fill="var(--accent-bg)" opacity="0.65" />

          <polyline
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2"
            strokeLinejoin="round"
            points={polyline}
          />

          {coords.map((c) => {
            const isJump = biggestJump && c.p.stepIndex === biggestJump.stepIndex;
            const isDeep = deepestReasoning && c.p.stepIndex === deepestReasoning.stepIndex;
            if (!isJump && !isDeep) return null;
            return (
              <circle
                key={c.p.stepIndex}
                cx={c.x}
                cy={c.y}
                r="4"
                fill={isJump ? "var(--warn)" : "var(--danger)"}
              />
            );
          })}

          {active && (
            <g>
              <line
                x1={active.x}
                y1={padTop}
                x2={active.x}
                y2={baselineY}
                stroke="var(--fg-3)"
                strokeWidth="1"
              />
              <circle
                cx={active.x}
                cy={active.y}
                r="5"
                fill="var(--accent)"
                stroke="var(--bg-1)"
                strokeWidth="2"
              />
            </g>
          )}

          <rect
            x={padLeft}
            y={padTop}
            width={plotW}
            height={plotH}
            fill="transparent"
            style={{ cursor: "crosshair" }}
          />

          <text
            x={padLeft}
            y={height - 5}
            textAnchor="start"
            fill="var(--fg-3)"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            Turn 1
          </text>
          <text
            x={padLeft + plotW / 2}
            y={height - 5}
            textAnchor="middle"
            fill="var(--fg-3)"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            Turn {Math.ceil(points.length / 2)}
          </text>
          <text
            x={width - padRight}
            y={height - 5}
            textAnchor="end"
            fill="var(--fg-3)"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            Turn {points.length}
          </text>
        </svg>
      </div>

      <div
        style={{
          marginTop: 8,
          paddingTop: 8,
          borderTop: "1px solid var(--border-2)",
          fontSize: 11,
          color: "var(--fg-2)",
          minHeight: 20,
        }}
      >
        {active ? (
          <div className="row" style={{ gap: 10 }}>
            <strong style={{ color: "var(--fg-1)" }}>
              Turn {active.idx + 1} (step #{active.p.stepIndex})
            </strong>
            <span className="mono">Context: {fmtTokens(active.p.totalInputTokens)}</span>
            {active.idx > 0 && (
              <span
                className="mono"
                style={{
                  color:
                    active.p.deltaTokens < 0
                      ? "var(--ok)"
                      : active.p.deltaTokens >= 15_000
                        ? "var(--warn)"
                        : "var(--fg-2)",
                }}
              >
                {active.p.deltaTokens >= 0 ? "+" : ""}
                {fmtTokens(active.p.deltaTokens)}
              </span>
            )}
            {active.p.reasoningTokensEst > 0 && (
              <span className="mono">~{fmtTokens(active.p.reasoningTokensEst)} reasoning</span>
            )}
            {active.p.tools.length > 0 && (
              <span className="mono" style={{ color: "var(--fg-3)" }}>
                tools: {active.p.tools.slice(0, 4).join(", ")}
                {active.p.tools.length > 4 ? ` +${active.p.tools.length - 4}` : ""}
              </span>
            )}
          </div>
        ) : (
          <div className="row" style={{ gap: 12 }}>
            {biggestJump && biggestJump.deltaTokens > 0 && (
              <span>
                <strong style={{ color: "var(--warn)" }}>● Biggest jump:</strong> step #
                {biggestJump.stepIndex} (+{fmtTokens(biggestJump.deltaTokens)}
                {biggestJump.tools.length ? ` · ${biggestJump.tools.slice(0, 3).join(", ")}` : ""})
              </span>
            )}
            {deepestReasoning && deepestReasoning.reasoningTokensEst > 0 && (
              <span>
                <strong style={{ color: "var(--danger)" }}>● Deepest reasoning:</strong> step #
                {deepestReasoning.stepIndex} (~{fmtTokens(deepestReasoning.reasoningTokensEst)}
                {deepestReasoning.tools.length
                  ? ` · ${deepestReasoning.tools.slice(0, 3).join(", ")}`
                  : ""}
                )
              </span>
            )}
            {resetMarkers.length > 0 && (
              <span>
                <strong style={{ color: "var(--warn)" }}>┆</strong> {resetMarkers.length} cache
                reset{resetMarkers.length === 1 ? "" : "s"}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
