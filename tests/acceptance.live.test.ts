import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultAntigravityPaths } from "../src/server/antigravity-db.js";
import { SessionAnalyzerService } from "../src/server/service.js";

const paths = defaultAntigravityPaths();
const hasLiveDb = existsSync(paths.dbPath);

describe.skipIf(!hasLiveDb)("live acceptance over real ~/.gemini/antigravity/", () => {
  it("lists sessions, runs FTS search, loads session detail, and builds improvement summary read-only", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "sa-live-cache-"));
    const service = new SessionAnalyzerService(paths, join(tempDir, "index.sqlite"));

    try {
      const listed = service.listSessions({ limit: 20, sort: "worst" });
      expect(listed.total).toBeGreaterThan(0);
      expect(listed.items.length).toBeGreaterThan(0);

      const first = listed.items[0];
      expect(first).toBeDefined();
      if (first) {
        const detail = service.getSessionDetail(first.conversationId);
        expect(detail).not.toBeNull();
        expect(detail?.conversationId).toBe(first.conversationId);
        expect(detail?.inputTokens).toBeGreaterThanOrEqual(0);

        const prompt = service.buildAskAiPrompt({
          kind: "session",
          conversationId: first.conversationId,
        });
        expect(prompt?.prompt).toContain("session-retro");
      }

      const summary = service.getImprovementSummary({ windowDays: 14 });
      expect(summary.workspaces.length).toBeGreaterThan(0);
      expect(summary.currentWindow.sessionCount).toBeGreaterThanOrEqual(0);
    } finally {
      service.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
