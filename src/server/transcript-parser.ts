import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import type {
  CacheResetEvent,
  ContextPoint,
  FailedCallRecord,
  FileTouchedRecord,
  RepeatedCallGroup,
  StepDetailPayload,
  ToolBreakdownEntry,
  VerificationStatus,
  VerifyEvent,
} from "../shared/types.js";
import { redactSecrets, sanitizeHomePath, tailText, trimText } from "./redactor.js";

const READ_TOOLS = new Set(["read_file", "view_file", "view_file_outline", "view_code_item"]);
const WRITE_TOOLS = new Set([
  "write_file",
  "edit_file",
  "write_to_file",
  "replace_file_content",
  "multi_replace_file_content",
]);

export interface ParsedTranscript {
  readonly stepCount: number;
  readonly userTurnCount: number;
  readonly about: string;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly durationSeconds: number | null;
  readonly models: readonly string[];
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly outputTokens: number;
  readonly cacheHitRate: number | null;
  readonly reasoningTokensEst: number;
  readonly reasoningShare: number | null;
  readonly toolCallCount: number;
  readonly failedCallCount: number;
  readonly benignNonzeroCount: number;
  readonly unrecordedExitCount: number;
  readonly writeCount: number;
  readonly verificationStatus: VerificationStatus;
  readonly unverifiedEditCount: number;
  readonly learnedInSession: boolean;
  readonly lastLearnStepIndex: number | null;
  readonly lastGlobalLearnStepIndex: number | null;
  readonly lastProjectLearnStepIndex: number | null;
  readonly verifyEvents: readonly VerifyEvent[];
  readonly toolBreakdown: readonly ToolBreakdownEntry[];
  readonly failedCalls: readonly FailedCallRecord[];
  readonly repeatedCalls: readonly RepeatedCallGroup[];
  readonly filesTouched: readonly FileTouchedRecord[];
  readonly cacheResetEvents: readonly CacheResetEvent[];
  readonly contextSeries: readonly ContextPoint[];
  readonly biggestContextJump: ContextPoint | null;
  readonly deepestReasoningTurn: ContextPoint | null;
  readonly summary: string;
}

interface PendingToolCall {
  readonly name: string;
  readonly args: Record<string, unknown>;
  readonly mcpTarget: string | null;
  readonly argsKey: string;
  readonly argsPreview: string;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function asString(val: unknown): string {
  return typeof val === "string" ? val : "";
}

function asNonNegInt(val: unknown): number {
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0) return 0;
  return Math.trunc(val);
}

function parseToolArgs(raw: unknown): Record<string, unknown> {
  if (isRecord(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isRecord(parsed)) return parsed;
    } catch {
      return {};
    }
  }
  return {};
}

export function normalizeShellCommand(rawCmd: string): string {
  let cmd = rawCmd.trim().replace(/^["']|["']$/g, "");
  cmd = cmd.replace(/^(?:cd\s+(?:"[^"]+"|'[^']+'|\S+)\s*(?:&&|;)\s*)+/, "");
  cmd = cmd.replace(/^(?:set\s+-[a-zA-Z]+\s*(?:&&|;|\n)\s*)+/, "").trim();
  if (!cmd) return "(empty)";

  const parts = cmd.split(/\s+/);
  let i = 0;
  while (i < parts.length) {
    const part = parts[i];
    if (part !== undefined && /^[A-Za-z_][A-Za-z0-9_]*=/.test(part)) {
      i += 1;
    } else {
      break;
    }
  }
  const first = parts[i];
  if (!first) return "(env-only)";
  const p0 = first.split("/").pop() ?? first;
  const p1 = parts[i + 1] && !parts[i + 1]?.startsWith("-") ? (parts[i + 1] ?? "") : "";
  const p2 = parts[i + 2] && !parts[i + 2]?.startsWith("-") ? (parts[i + 2] ?? "") : "";

  if (p0 === "pnpm" || p0 === "npm" || p0 === "bun" || p0 === "yarn") {
    const sub = p1 === "run" || p1 === "test" || p1 === "x" || p1 === "exec" ? p2 : "";
    return [p0, p1, sub].filter(Boolean).join(" ");
  }
  if (p0 === "gh" || p0 === "git" || p0 === "wrangler" || p0 === "docker" || p0 === "uv") {
    const sub =
      p1 === "pr" || p1 === "issue" || p1 === "api" || p1 === "run" || p1 === "branch" ? p2 : "";
    return [p0, p1, sub].filter(Boolean).join(" ");
  }
  return [p0, p1].filter(Boolean).join(" ");
}

export function isBenignNonzeroExit(cmd: string, exitCode: number): boolean {
  const norm = normalizeShellCommand(cmd);
  if (
    exitCode === 1 &&
    (norm === "rg" ||
      norm.startsWith("rg ") ||
      norm === "grep" ||
      norm.startsWith("grep ") ||
      norm === "diff" ||
      norm.startsWith("diff "))
  ) {
    return true;
  }
  if (exitCode === 8 && norm.startsWith("gh pr checks")) {
    return true;
  }
  return false;
}

export function classifyVerifyCommand(
  rawCmd: string,
): "test" | "lint" | "typecheck" | "build" | null {
  const lower = rawCmd.toLowerCase();
  if (
    /\b(pytest|vitest|jest|mocha|cargo\s+test|go\s+test|bun\s+test|pnpm\s+test|npm\s+test|pnpm\s+verify)\b/.test(
      lower,
    )
  ) {
    return "test";
  }
  if (
    /\b(biome|eslint|ruff|clippy|oxlint|prettier|pnpm\s+lint|npm\s+run\s+lint|pnpm\s+format:check)\b/.test(
      lower,
    )
  ) {
    return "lint";
  }
  if (/\b(tsc\b|pyright|mypy|\bty\s+check|cargo\s+check|pnpm\s+typecheck)\b/.test(lower)) {
    return "typecheck";
  }
  if (/\b(pnpm\s+build|npm\s+run\s+build|vite\s+build|cargo\s+build|go\s+build)\b/.test(lower)) {
    return "build";
  }
  return null;
}

export function classifyToolFailure(
  toolName: string,
  args: Record<string, unknown>,
  content: string,
  errorText: string,
  exitCode: number | null,
): string {
  const combined = `${errorText}\n${content}`.toLowerCase();
  if (toolName === "read_file" || toolName === "view_file") {
    if (
      combined.includes("file does not exist") ||
      combined.includes("enoent") ||
      combined.includes("no such file")
    ) {
      return "read_file:missing_file";
    }
    if (combined.includes("invalid line range") || combined.includes("startline")) {
      return "read_file:bad_line_range";
    }
    if (combined.includes("failed to parse path") || combined.includes("absolute path")) {
      return "read_file:relative_path";
    }
    return "read_file:other";
  }
  if (
    toolName === "edit_file" ||
    toolName === "replace_file_content" ||
    toolName === "multi_replace_file_content"
  ) {
    if (combined.includes("no edits were applied") || combined.includes("overlap")) {
      return "edit_file:batch_rejected";
    }
    if (combined.includes("target content not found") || combined.includes("not found in file")) {
      return "edit_file:target_not_found";
    }
    return "edit_file:other";
  }
  if (toolName === "call_mcp_tool") {
    const srv = asString(args.ServerName).replace(/^"|"$/g, "") || "unknown";
    const tn = asString(args.ToolName).replace(/^"|"$/g, "") || "unknown";
    return `mcp:${srv}.${tn}`;
  }
  if (toolName === "run_command") {
    const cmd = asString(args.CommandLine) || asString(args.command);
    const verifyKind = classifyVerifyCommand(cmd);
    if (verifyKind) return `verify:${verifyKind}_failed`;
    const norm = normalizeShellCommand(cmd);
    return exitCode !== null ? `shell:${norm} (exit ${exitCode})` : `shell:${norm}`;
  }
  return `${toolName}:error`;
}

function extractRawFilePath(args: Record<string, unknown>): string | null {
  const candidate =
    asString(args.Path) ||
    asString(args.path) ||
    asString(args.TargetFile) ||
    asString(args.AbsolutePath) ||
    asString(args.file_path);
  if (!candidate) return null;
  const cleaned = candidate.replace(/^"|"$/g, "").trim();
  return cleaned || null;
}

function resolveFullFilePath(rawPath: string, workspacePath: string | null): string | null {
  if (isAbsolute(rawPath)) return rawPath;
  if (rawPath.startsWith("~/")) {
    return join(homedir(), rawPath.slice(2));
  }
  if (workspacePath && isAbsolute(workspacePath)) {
    return resolve(workspacePath, rawPath);
  }
  return null;
}

export function isLearningOrDocWrite(rawPath: string | null): boolean {
  if (!rawPath) return false;
  const norm = rawPath.replace(/\\/g, "/").toLowerCase();
  if (
    norm.includes("/.gemini/") ||
    norm.startsWith("~/.gemini/") ||
    norm.includes("/.agents/skills/") ||
    norm.startsWith("~/.agents/skills/") ||
    norm.includes("/.agents/rules/") ||
    norm.startsWith("~/.agents/rules/")
  ) {
    return true;
  }
  return /\.(md|mdx|txt)$/i.test(norm);
}

function classifyLearningFilePath(rawPath: string | null): "global" | "project" | null {
  if (!rawPath) return null;
  const norm = rawPath.replace(/\\/g, "/");
  const lower = norm.toLowerCase();
  if (
    lower.includes("/.gemini/config/rules/") ||
    lower.startsWith("~/.gemini/config/rules/") ||
    lower.includes("/.agents/skills/") ||
    lower.startsWith("~/.agents/skills/")
  ) {
    return "global";
  }
  const base = basename(norm).toUpperCase();
  if (base === "AGENTS.MD" || base === "REVIEW.MD" || base === "CLAUDE.MD") {
    return "project";
  }
  if (base === "SKILL.MD" || lower.includes("/.agents/rules/")) {
    return "global";
  }
  return null;
}

function isLearnUserInput(content: string): boolean {
  const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(content);
  const body = (reqMatch?.[1] ?? content).trim();
  return /^\/learn\b/i.test(body);
}

function stableArgsKey(toolName: string, args: Record<string, unknown>): string {
  const entries = Object.entries(args)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`);
  return `${toolName}|${entries.join("&")}`;
}

function summarizeArgs(toolName: string, args: Record<string, unknown>): string {
  if (toolName === "run_command") {
    const cmd = asString(args.CommandLine) || asString(args.command);
    return trimText(redactSecrets(cmd), 140);
  }
  if (toolName === "call_mcp_tool") {
    const srv = asString(args.ServerName);
    const tn = asString(args.ToolName);
    return trimText(redactSecrets(`${srv}.${tn} ${JSON.stringify(args.Arguments ?? {})}`), 140);
  }
  const fp = extractRawFilePath(args);
  if (fp) return trimText(redactSecrets(sanitizeHomePath(fp)), 140);
  return trimText(redactSecrets(JSON.stringify(args)), 140);
}

function parseTimestampMs(ts: string): number | null {
  if (!ts) return null;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : null;
}

export function parseTranscriptContent(
  rawContent: string,
  options?: { readonly workspacePath?: string | null },
): ParsedTranscript {
  const workspacePath = options?.workspacePath ?? null;
  let stepCount = 0;
  let userTurnCount = 0;
  let about = "";
  let startedAt: string | null = null;
  let endedAt: string | null = null;
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let reasoningTokensEst = 0;
  let toolCallCount = 0;
  let failedCallCount = 0;
  let benignNonzeroCount = 0;
  let unrecordedExitCount = 0;
  let writeCount = 0;
  let lastWriteStep = -1;
  let lastVerifyAfterWrite: VerifyEvent | null = null;
  let learnedInSession = false;
  let lastLearnStepIndex: number | null = null;
  let lastGlobalLearnStepIndex: number | null = null;
  let lastProjectLearnStepIndex: number | null = null;

  const models = new Set<string>();
  let lastModel = "";
  let prevCacheRead = 0;
  let prevTotalInput = 0;

  const toolStats = new Map<string, { count: number; failed: number; estResultTokens: number }>();
  const failedCalls: FailedCallRecord[] = [];
  const callCounts = new Map<
    string,
    { toolName: string; argsPreview: string; count: number; failed: number; lastStepIndex: number }
  >();
  const fileCounts = new Map<
    string,
    { path: string; fullPath: string | null; reads: number; writes: number }
  >();
  const cacheResetEvents: CacheResetEvent[] = [];
  const contextSeries: ContextPoint[] = [];
  const verifyEvents: VerifyEvent[] = [];

  let pending: PendingToolCall[] = [];

  const lines = rawContent.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(parsed)) continue;

    stepCount += 1;
    const typ = asString(parsed.type);
    const createdAt = asString(parsed.created_at);
    const stepIndex =
      typeof parsed.step_index === "number" && Number.isFinite(parsed.step_index)
        ? Math.trunc(parsed.step_index)
        : stepCount - 1;

    if (createdAt) {
      if (startedAt === null) startedAt = createdAt;
      endedAt = createdAt;
    }

    if (typ === "USER_INPUT") {
      userTurnCount += 1;
      const content = asString(parsed.content).trim();
      if (!about && content) {
        about = trimText(redactSecrets(content), 400);
      }
      if (isLearnUserInput(content)) {
        learnedInSession = true;
        lastLearnStepIndex = stepIndex;
        lastGlobalLearnStepIndex = stepIndex;
        lastProjectLearnStepIndex = stepIndex;
      }
      continue;
    }

    if (typ === "CHECKPOINT") {
      cacheResetEvents.push({
        stepIndex,
        kind: "compaction",
        createdAt,
        summary: "Context compacted into checkpoint — earlier prefix replaced by summary",
      });
      prevCacheRead = 0;
      continue;
    }

    if (typ === "PLANNER_RESPONSE") {
      const inTok = asNonNegInt(parsed.input_tokens);
      const cacheTok = asNonNegInt(parsed.cache_read_tokens);
      const outTok = asNonNegInt(parsed.output_tokens);
      const thinking = asString(parsed.thinking);
      const turnReasoningEst = Math.floor(thinking.length / 4);

      inputTokens += inTok;
      cacheReadTokens += cacheTok;
      outputTokens += outTok;
      reasoningTokensEst += turnReasoningEst;

      const model = asString(parsed.model);
      if (model) {
        models.add(model);
        if (lastModel && model !== lastModel) {
          cacheResetEvents.push({
            stepIndex,
            kind: "model_switch",
            createdAt,
            summary: `Switched model from ${lastModel} to ${model} — prompt cache rebuilt`,
          });
        }
        lastModel = model;
      }

      // Detect unexpected cache drops (previous turn had >= 8k cached tokens and this turn dropped > 80%).
      if (prevCacheRead >= 8_000 && cacheTok < prevCacheRead * 0.2) {
        const alreadyLogged = cacheResetEvents.some(
          (e) => e.stepIndex === stepIndex || e.stepIndex === stepIndex - 1,
        );
        if (!alreadyLogged) {
          cacheResetEvents.push({
            stepIndex,
            kind: "cache_drop",
            createdAt,
            summary: `Prompt cache dropped from ${prevCacheRead.toLocaleString()} to ${cacheTok.toLocaleString()} tokens`,
          });
        }
      }
      prevCacheRead = cacheTok;

      const totalTurnInput = inTok + cacheTok;
      const deltaTokens = prevTotalInput > 0 ? totalTurnInput - prevTotalInput : totalTurnInput;
      prevTotalInput = totalTurnInput;

      const rawToolCalls = Array.isArray(parsed.tool_calls) ? parsed.tool_calls : [];
      const turnTools: string[] = [];
      pending = [];

      for (const tc of rawToolCalls) {
        if (!isRecord(tc)) continue;
        const name = asString(tc.name) || asString(tc.tool_name) || "unknown";
        const args = parseToolArgs(tc.args ?? tc.arguments);
        const mcpTarget =
          name === "call_mcp_tool"
            ? `${asString(args.ServerName) || "?"}.${asString(args.ToolName) || "?"}`
            : null;
        const displayTool = mcpTarget ? `mcp:${mcpTarget}` : name;

        toolCallCount += 1;
        turnTools.push(displayTool);

        const existing = toolStats.get(displayTool) ?? {
          count: 0,
          failed: 0,
          estResultTokens: 0,
        };
        existing.count += 1;
        toolStats.set(displayTool, existing);

        const argsKey = stableArgsKey(displayTool, args);
        const argsPreview = summarizeArgs(name, args);
        const repeat = callCounts.get(argsKey) ?? {
          toolName: displayTool,
          argsPreview,
          count: 0,
          failed: 0,
          lastStepIndex: stepIndex,
        };
        repeat.count += 1;
        repeat.lastStepIndex = stepIndex;
        callCounts.set(argsKey, repeat);

        if (READ_TOOLS.has(name) || WRITE_TOOLS.has(name)) {
          const rawFp = extractRawFilePath(args);
          if (rawFp) {
            const fullPath = resolveFullFilePath(rawFp, workspacePath);
            const displayPath = sanitizeHomePath(fullPath ?? rawFp);
            const key = fullPath ?? displayPath;
            const fc = fileCounts.get(key) ?? {
              path: displayPath,
              fullPath,
              reads: 0,
              writes: 0,
            };
            if (WRITE_TOOLS.has(name)) {
              fc.writes += 1;
            } else {
              fc.reads += 1;
            }
            fileCounts.set(key, fc);
          }
          if (WRITE_TOOLS.has(name)) {
            const learnKind = classifyLearningFilePath(rawFp);
            if (learnKind) {
              learnedInSession = true;
              lastLearnStepIndex = stepIndex;
              if (learnKind === "global") lastGlobalLearnStepIndex = stepIndex;
              if (learnKind === "project") lastProjectLearnStepIndex = stepIndex;
            }
            if (!isLearningOrDocWrite(rawFp)) {
              writeCount += 1;
              lastWriteStep = stepIndex;
              lastVerifyAfterWrite = null;
            }
          }
        }

        pending.push({ name, args, mcpTarget, argsKey, argsPreview });
      }

      if (totalTurnInput > 0 || turnReasoningEst > 0) {
        contextSeries.push({
          stepIndex,
          totalInputTokens: totalTurnInput,
          deltaTokens,
          reasoningTokensEst: turnReasoningEst,
          tools: turnTools,
        });
      }
      continue;
    }

    if (typ === "GENERIC" && pending.length > 0) {
      const call = pending.shift();
      if (!call) continue;

      const content = asString(parsed.content);
      const errorText = asString(parsed.error);
      const status = asString(parsed.status);
      const exitCode =
        typeof parsed.exit_code === "number" && Number.isFinite(parsed.exit_code)
          ? Math.trunc(parsed.exit_code)
          : null;
      const truncated =
        Array.isArray(parsed.truncated_fields) && parsed.truncated_fields.length > 0;

      const displayTool = call.mcpTarget ? `mcp:${call.mcpTarget}` : call.name;
      const stat = toolStats.get(displayTool);
      if (stat) {
        stat.estResultTokens += Math.floor(content.length / 4);
      }

      let isFailure = status === "ERROR";

      if (call.name === "run_command") {
        const rawCmd = asString(call.args.CommandLine) || asString(call.args.command);
        const verifyKind = classifyVerifyCommand(rawCmd);

        if (exitCode === null) {
          unrecordedExitCount += 1;
        } else if (exitCode !== 0) {
          if (isBenignNonzeroExit(rawCmd, exitCode)) {
            benignNonzeroCount += 1;
            isFailure = false;
          } else {
            isFailure = true;
          }
        }

        if (verifyKind) {
          const passed = exitCode === null ? null : exitCode === 0;
          const ev: VerifyEvent = {
            stepIndex,
            command: trimText(redactSecrets(normalizeShellCommand(rawCmd)), 100),
            kind: verifyKind,
            exitCode,
            passed,
            createdAt,
          };
          verifyEvents.push(ev);
          if (lastWriteStep >= 0 && stepIndex > lastWriteStep) {
            lastVerifyAfterWrite = ev;
          }
        }
      }

      if (isFailure) {
        failedCallCount += 1;
        if (stat) stat.failed += 1;
        const rep = callCounts.get(call.argsKey);
        if (rep) rep.failed += 1;

        const cause = classifyToolFailure(call.name, call.args, content, errorText, exitCode);
        const rawShort =
          errorText || tailText(content, 180) || (exitCode !== null ? `exit ${exitCode}` : "error");
        failedCalls.push({
          stepIndex,
          toolName: call.name,
          mcpTarget: call.mcpTarget,
          cause,
          shortError: trimText(redactSecrets(rawShort), 180),
          argsPreview: call.argsPreview,
          exitCode,
          truncated,
          createdAt,
        });
      }
    }
  }

  const totalInputAll = inputTokens + cacheReadTokens;
  const cacheHitRate = totalInputAll > 0 ? cacheReadTokens / totalInputAll : null;
  const reasoningShare =
    outputTokens > 0 ? Math.min(1, reasoningTokensEst / (outputTokens + reasoningTokensEst)) : null;

  const startMs = startedAt ? parseTimestampMs(startedAt) : null;
  const endMs = endedAt ? parseTimestampMs(endedAt) : null;
  const durationSeconds =
    startMs !== null && endMs !== null && endMs >= startMs
      ? Math.round((endMs - startMs) / 1000)
      : null;

  let verificationStatus: VerificationStatus = "no_edits";
  let unverifiedEditCount = 0;
  if (writeCount > 0) {
    if (lastVerifyAfterWrite === null) {
      verificationStatus = "unverified";
      unverifiedEditCount = writeCount;
    } else if (lastVerifyAfterWrite.passed === true) {
      verificationStatus = "verified";
    } else if (lastVerifyAfterWrite.passed === false) {
      verificationStatus = "failed";
      unverifiedEditCount = writeCount;
    } else {
      // Verification command ran, but exit_code was omitted in compact transcript.
      verificationStatus = "verified";
    }
  }

  const toolBreakdown: ToolBreakdownEntry[] = [...toolStats.entries()]
    .map(([name, st]) => ({
      name,
      count: st.count,
      failed: st.failed,
      estResultTokens: st.estResultTokens,
    }))
    .sort((a, b) => b.count - a.count || b.failed - a.failed);

  const repeatedCalls: RepeatedCallGroup[] = [...callCounts.values()]
    .filter((c) => c.count >= 3)
    .sort((a, b) => b.count - a.count || b.failed - a.failed);

  const filesTouched: FileTouchedRecord[] = [...fileCounts.values()]
    .map((c) => ({ path: c.path, fullPath: c.fullPath, reads: c.reads, writes: c.writes }))
    .sort((a, b) => b.writes - a.writes || b.reads - a.reads);

  let biggestContextJump: ContextPoint | null = null;
  let deepestReasoningTurn: ContextPoint | null = null;
  for (let i = 0; i < contextSeries.length; i += 1) {
    const pt = contextSeries[i];
    if (!pt) continue;
    // Skip Turn 0 for biggest jump since its delta is just the initial prompt + system context.
    if (
      i > 0 &&
      pt.deltaTokens > 0 &&
      (biggestContextJump === null || pt.deltaTokens > biggestContextJump.deltaTokens)
    ) {
      biggestContextJump = pt;
    }
    if (
      pt.reasoningTokensEst > 0 &&
      (deepestReasoningTurn === null ||
        pt.reasoningTokensEst > deepestReasoningTurn.reasoningTokensEst)
    ) {
      deepestReasoningTurn = pt;
    }
  }

  const verifyPhrase =
    verificationStatus === "verified"
      ? "verified"
      : verificationStatus === "failed"
        ? "verify failed"
        : verificationStatus === "unverified"
          ? "unverified edits"
          : "read-only";

  const summary =
    `${toolCallCount} tool call${toolCallCount === 1 ? "" : "s"}` +
    (failedCallCount > 0 ? ` (${failedCallCount} failed)` : "") +
    `; ${writeCount} write${writeCount === 1 ? "" : "s"} (${verifyPhrase})`;

  return {
    stepCount,
    userTurnCount,
    about,
    startedAt,
    endedAt,
    durationSeconds,
    models: [...models],
    inputTokens,
    cacheReadTokens,
    outputTokens,
    cacheHitRate,
    reasoningTokensEst,
    reasoningShare,
    toolCallCount,
    failedCallCount,
    benignNonzeroCount,
    unrecordedExitCount,
    writeCount,
    verificationStatus,
    unverifiedEditCount,
    learnedInSession,
    lastLearnStepIndex,
    lastGlobalLearnStepIndex,
    lastProjectLearnStepIndex,
    verifyEvents,
    toolBreakdown,
    failedCalls,
    repeatedCalls,
    filesTouched,
    cacheResetEvents,
    contextSeries,
    biggestContextJump,
    deepestReasoningTurn,
    summary,
  };
}

export function parseTranscriptFile(
  filePath: string,
  options?: { readonly workspacePath?: string | null },
): ParsedTranscript {
  const raw = readFileSync(filePath, "utf8");
  return parseTranscriptContent(raw, options);
}

export function readStepDetail(
  compactPath: string | null,
  fullPath: string | null,
  conversationId: string,
  targetStepIndex: number,
): StepDetailPayload | null {
  const tryFile = (filePath: string, fromFullTranscript: boolean): StepDetailPayload | null => {
    let raw: string;
    try {
      raw = readFileSync(filePath, "utf8");
    } catch {
      return null;
    }
    let pending: PendingToolCall[] = [];
    let lineIndex = 0;

    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (!isRecord(parsed)) continue;

      const typ = asString(parsed.type);
      const stepIndex =
        typeof parsed.step_index === "number" && Number.isFinite(parsed.step_index)
          ? Math.trunc(parsed.step_index)
          : lineIndex;
      lineIndex += 1;

      if (typ === "PLANNER_RESPONSE") {
        pending = [];
        const rawCalls = Array.isArray(parsed.tool_calls) ? parsed.tool_calls : [];
        for (const tc of rawCalls) {
          if (!isRecord(tc)) continue;
          const name = asString(tc.name) || asString(tc.tool_name) || "unknown";
          const args = parseToolArgs(tc.args ?? tc.arguments);
          pending.push({
            name,
            args,
            mcpTarget: null,
            argsKey: "",
            argsPreview: "",
          });
        }
        continue;
      }

      if (typ === "GENERIC" && pending.length > 0) {
        const call = pending.shift();
        if (!call) continue;
        if (stepIndex === targetStepIndex) {
          const content = asString(parsed.content);
          const errorText = asString(parsed.error);
          const exitCode =
            typeof parsed.exit_code === "number" && Number.isFinite(parsed.exit_code)
              ? Math.trunc(parsed.exit_code)
              : null;
          return {
            conversationId,
            stepIndex,
            toolName: call.name,
            argsJson: redactSecrets(trimText(JSON.stringify(call.args, null, 2), 2_000)),
            outputTail: redactSecrets(tailText(content, 2_400)),
            errorText: redactSecrets(trimText(errorText, 1_200)),
            exitCode,
            fromFullTranscript,
          };
        }
      }
    }
    return null;
  };

  if (fullPath) {
    const fullResult = tryFile(fullPath, true);
    if (fullResult) return fullResult;
  }
  if (compactPath) {
    return tryFile(compactPath, false);
  }
  return null;
}
