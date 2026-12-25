import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve, sep } from "node:path";

const ANSI_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`, "g");

interface SecretPattern {
  readonly regex: RegExp;
  readonly replacement: string;
}

const SECRET_PATTERNS: readonly SecretPattern[] = [
  {
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: "[REDACTED_PRIVATE_KEY]",
  },
  {
    regex: /\bsk-(?:proj-|ant-[a-z0-9-]+-)?[A-Za-z0-9_-]{16,}\b/g,
    replacement: "[REDACTED_API_KEY]",
  },
  {
    regex: /\bAIza[0-9A-Za-z_-]{20,}\b/g,
    replacement: "[REDACTED_GOOGLE_KEY]",
  },
  {
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
    replacement: "[REDACTED_GH_TOKEN]",
  },
  {
    regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replacement: "[REDACTED_GH_TOKEN]",
  },
  {
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replacement: "[REDACTED_SLACK_TOKEN]",
  },
  {
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: "[REDACTED_AWS_KEY]",
  },
  {
    regex: /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi,
    replacement: "$1[REDACTED_TOKEN]",
  },
  {
    regex: /\b(x-(?:antigravity|codeium)-csrf-token\s*[:=]\s*["']?)[A-Za-z0-9._~+/=-]{6,}/gi,
    replacement: "$1[REDACTED_CSRF]",
  },
  {
    regex:
      /\b([A-Z][A-Z0-9_]*(?:SECRET|TOKEN|API_KEY|ACCESS_KEY|PASSWORD|PASSWD|PRIVATE_KEY)[A-Z0-9_]*\s*=\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s"';&|]+)/g,
    replacement: "$1[REDACTED]",
  },
];

export function stripAnsi(input: string): string {
  return input.replace(ANSI_RE, "");
}

export function sanitizeHomePath(input: string): string {
  const home = homedir();
  let out = input;
  if (home.length > 1) {
    out = out.split(home).join("~");
  }
  return out.replace(/\/Users\/[^/\s"']+/g, "~");
}

export function redactSecrets(input: string): string {
  let out = stripAnsi(input);
  for (const { regex, replacement } of SECRET_PATTERNS) {
    out = out.replace(regex, replacement);
  }
  return out;
}

export function trimText(input: string, maxChars: number): string {
  const clean = input.trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(0, maxChars - 1))}…`;
}

export function tailText(input: string, maxChars: number): string {
  const clean = input.trim();
  if (clean.length <= maxChars) return clean;
  return `…${clean.slice(clean.length - Math.max(0, maxChars - 1))}`;
}

export function isValidConversationId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id) && !id.includes("..");
}

/**
 * Resolves `candidatePath` and guarantees it stays inside `allowedRoot`,
 * following symlinks so symlink escapes are rejected.
 */
export function resolveConfinedPath(allowedRoot: string, candidatePath: string): string | null {
  if (!allowedRoot || !candidatePath) return null;
  let realRoot: string;
  try {
    realRoot = realpathSync(allowedRoot);
  } catch {
    return null;
  }

  const target = isAbsolute(candidatePath) ? candidatePath : resolve(realRoot, candidatePath);

  let realTarget: string;
  try {
    // Reject dangling symlinks or nonexistent files cleanly.
    lstatSync(target);
    realTarget = realpathSync(target);
  } catch {
    return null;
  }

  if (realTarget === realRoot) return realTarget;
  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  if (!realTarget.startsWith(prefix)) return null;
  return realTarget;
}
