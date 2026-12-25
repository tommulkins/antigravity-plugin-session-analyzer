import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import type { IdeOption } from "../shared/types.js";

interface IdeTarget {
  readonly id: string;
  readonly label: string;
  readonly macApp?: string;
  readonly cliBin?: string;
}

const KNOWN_IDES: readonly IdeTarget[] = [
  { id: "cursor", label: "Cursor", macApp: "Cursor", cliBin: "cursor" },
  { id: "code", label: "VS Code", macApp: "Visual Studio Code", cliBin: "code" },
  { id: "zed", label: "Zed", macApp: "Zed", cliBin: "zed" },
  { id: "windsurf", label: "Windsurf", macApp: "Windsurf", cliBin: "windsurf" },
  { id: "antigravity", label: "Antigravity", macApp: "Antigravity" },
];

function macAppExists(appName: string): boolean {
  return (
    existsSync(`/Applications/${appName}.app`) ||
    existsSync(`${process.env.HOME ?? ""}/Applications/${appName}.app`)
  );
}

function cliInPath(bin: string): boolean {
  const pathEnv = process.env.PATH ?? "";
  const sep = process.platform === "win32" ? ";" : ":";
  for (const dir of pathEnv.split(sep)) {
    if (!dir) continue;
    if (existsSync(`${dir}/${bin}`)) return true;
  }
  return false;
}

export function detectAvailableIdes(): readonly IdeOption[] {
  const out: IdeOption[] = [];
  for (const ide of KNOWN_IDES) {
    if (process.platform === "darwin") {
      if ((ide.macApp && macAppExists(ide.macApp)) || (ide.cliBin && cliInPath(ide.cliBin))) {
        out.push({ id: ide.id, label: ide.label });
      }
    } else if (ide.cliBin && cliInPath(ide.cliBin)) {
      out.push({ id: ide.id, label: ide.label });
    }
  }
  out.push({ id: "default", label: "System Default" });
  return out;
}

export function launchFileInIde(
  realPath: string,
  ideId?: string,
): { readonly opened: boolean; readonly ideLabel: string; readonly error?: string } {
  const available = detectAvailableIdes();
  const preferredId = ideId || process.env.SESSION_ANALYZER_IDE || available[0]?.id || "default";
  const target = KNOWN_IDES.find((k) => k.id === preferredId);

  let cmd: string;
  let args: string[];
  let label: string;

  if (process.platform === "darwin") {
    if (target?.macApp && macAppExists(target.macApp)) {
      cmd = "open";
      args = ["-a", target.macApp, realPath];
      label = target.label;
    } else if (target?.cliBin && cliInPath(target.cliBin)) {
      cmd = target.cliBin;
      args = [realPath];
      label = target.label;
    } else {
      cmd = "open";
      args = [realPath];
      label = "System Default";
    }
  } else if (process.platform === "win32") {
    if (target?.cliBin && cliInPath(target.cliBin)) {
      cmd = target.cliBin;
      args = [realPath];
      label = target.label;
    } else {
      cmd = "cmd";
      args = ["/c", "start", "", realPath];
      label = "System Default";
    }
  } else {
    if (target?.cliBin && cliInPath(target.cliBin)) {
      cmd = target.cliBin;
      args = [realPath];
      label = target.label;
    } else {
      cmd = "xdg-open";
      args = [realPath];
      label = "System Default";
    }
  }

  try {
    const child = spawn(cmd, args, {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    return { opened: true, ideLabel: label };
  } catch (err) {
    return {
      opened: false,
      ideLabel: label,
      error: err instanceof Error ? err.message : "Failed to launch IDE",
    };
  }
}

export function copyToSystemClipboard(text: string): {
  readonly copied: boolean;
  readonly error?: string;
} {
  const candidates: readonly (readonly [string, readonly string[]])[] =
    process.platform === "darwin"
      ? [["pbcopy", []]]
      : process.platform === "win32"
        ? [["clip", []]]
        : [
            ["wl-copy", []],
            ["xclip", ["-selection", "clipboard"]],
            ["xsel", ["--clipboard", "--input"]],
          ];

  for (const [cmd, args] of candidates) {
    try {
      const res = spawnSync(cmd, args, {
        input: text,
        encoding: "utf8",
        timeout: 3000,
      });
      if (!res.error && res.status === 0) {
        return { copied: true };
      }
    } catch {
      // Try next clipboard utility.
    }
  }
  return { copied: false, error: "System clipboard utility unavailable." };
}
