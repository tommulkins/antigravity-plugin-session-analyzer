import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";

const serverBundle = join(process.cwd(), "dist", "server.mjs");

describe.skipIf(!existsSync(serverBundle))("bundled MCP server smoke test", () => {
  it("advertises entrypoints, app-only tools, and serves the single-file UI resource", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "sa-mcp-smoke-"));
    const transport = new StdioClientTransport({
      command: "node",
      args: [serverBundle, `--data-dir=${dataDir}`],
    });
    const client = new Client({ name: "smoke-test", version: "0.1.0" });

    try {
      await client.connect(transport);

      const tools = await client.listTools();
      const openTool = tools.tools.find((t) => t.name === "open_session_analyzer");
      expect(openTool).toBeDefined();
      expect(tools.tools.some((t) => t.name === "list_sessions")).toBe(true);
      expect(tools.tools.some((t) => t.name === "read_touched_file")).toBe(true);
      expect(tools.tools.some((t) => t.name === "open_touched_file_in_ide")).toBe(true);
      expect(tools.tools.some((t) => t.name === "copy_to_clipboard")).toBe(true);
      expect(tools.tools.some((t) => t.name === "get_improvement_summary")).toBe(true);
      expect(tools.tools.some((t) => t.name === "build_ask_ai_prompt")).toBe(true);

      const resources = await client.listResources();
      const appRes = resources.resources.find((r) => r.uri === "ui://session-analyzer/app.html");
      expect(appRes).toBeDefined();
      expect(appRes?.mimeType).toBe("text/html;profile=mcp-app");

      const html = await client.readResource({ uri: "ui://session-analyzer/app.html" });
      const first = html.contents[0];
      expect(first && "text" in first ? first.text : "").toContain("<!doctype html>");
    } finally {
      await client.close();
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
