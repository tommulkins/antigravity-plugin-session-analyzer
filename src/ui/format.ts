import type { ImprovementTarget, VerificationStatus } from "../shared/types.js";

export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function fmtPct(v: number | null): string {
  return v === null ? "—" : `${Math.round(v * 100)}%`;
}

export function fmtDur(s: number | null): string {
  if (s === null) return "—";
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}m ${rem}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function parseDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const trimmed = iso.trim();
  if (!trimmed || trimmed.startsWith("0001-")) return null;
  // Normalize SQLite/Go space-separated timestamps with microsecond precision
  // (e.g. "2026-12-26 15:05:21.183616+00:00") so WebKit/Safari parses them reliably.
  const normalized = trimmed
    .replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})/, "$1T$2")
    .replace(/(\.\d{3})\d+/, "$1");
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() <= 1970) return null;
  return d;
}

export function fmtDate(iso: string | null | undefined): string {
  const d = parseDate(iso);
  if (!d) return "—";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString(undefined, {
    ...(sameYear ? {} : { year: "numeric" }),
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function fmtDateFull(iso: string | null | undefined): string {
  const d = parseDate(iso);
  if (!d) return "";
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function fmtDeltaPct(
  cur: number | null,
  prev: number | null,
  lowerIsBetter: boolean,
): {
  readonly text: string;
  readonly tone: "ok" | "danger" | "neutral";
} {
  if (cur === null || prev === null) return { text: "no prior baseline", tone: "neutral" };
  const diff = Math.round((cur - prev) * 100);
  if (diff === 0) return { text: "flat vs prior", tone: "neutral" };
  const sign = diff > 0 ? "+" : "";
  const improved = lowerIsBetter ? diff < 0 : diff > 0;
  return {
    text: `${sign}${diff}pp vs prior`,
    tone: improved ? "ok" : "danger",
  };
}

export function targetLabel(t: ImprovementTarget): string {
  switch (t) {
    case "antigravity_rule":
      return "Antigravity Rule";
    case "project_rule":
      return "Project Rule";
    case "lint_gate":
      return "Lint Gate";
    case "verification_gap":
      return "Verification Gap";
  }
}

export function verifyBadge(st: VerificationStatus): {
  readonly label: string;
  readonly cls: "ok" | "warn" | "danger" | "neutral";
  readonly description: string;
} {
  switch (st) {
    case "verified":
      return {
        label: "verified",
        cls: "ok",
        description:
          "A test, lint, typecheck, or build command ran and passed (exit 0) after the last file edit.",
      };
    case "unverified":
      return {
        label: "unverified edits",
        cls: "warn",
        description:
          "Files were written or edited, but no test, lint, typecheck, or build command ran after the last edit.",
      };
    case "failed":
      return {
        label: "verify failed",
        cls: "danger",
        description:
          "A test, lint, typecheck, or build command ran after the last file edit, but exited nonzero.",
      };
    case "no_edits":
      return {
        label: "read-only",
        cls: "neutral",
        description: "No file writes or edits occurred in this session.",
      };
  }
}
