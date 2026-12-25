import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import {
  isValidConversationId,
  redactSecrets,
  resolveConfinedPath,
  stripAnsi,
} from "../src/server/redactor.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("redactor & path confinement", () => {
  it("redacts known API keys, bearer tokens, CSRF headers, and private keys", () => {
    const sample = [
      "sk-proj-abcdefghijklmnopqrstuvwxyz123456",
      "ghp_1234567890abcdefghij1234567890",
      "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
      "x-antigravity-csrf-token: abcdef123456789",
      "AWS_SECRET_ACCESS_KEY=super_secret_value_123",
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA\n-----END RSA PRIVATE KEY-----",
    ].join("\n");

    const redacted = redactSecrets(sample);
    expect(redacted).not.toContain("abcdefghijklmnopqrstuvwxyz");
    expect(redacted).not.toContain("ghp_1234567890");
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiIs");
    expect(redacted).not.toContain("abcdef123456789");
    expect(redacted).not.toContain("super_secret_value_123");
    expect(redacted).not.toContain("MIIEpAIBAAKCAQEA");
  });

  it("strips ANSI color escape codes", () => {
    expect(stripAnsi("\u001b[31mFAIL\u001b[0m tests/a.test.ts")).toBe("FAIL tests/a.test.ts");
  });

  it("property law: generated sk-/ghp_/AIza tokens never survive redactSecrets", () => {
    const alphaNum = fc
      .array(
        fc.constantFrom(
          ..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split(""),
        ),
        {
          minLength: 24,
          maxLength: 36,
        },
      )
      .map((chars) => chars.join(""));

    fc.assert(
      fc.property(alphaNum, fc.string({ maxLength: 40 }), (secret, pad) => {
        const sk = `sk-${secret}`;
        const ghp = `ghp_${secret}`;
        const aiza = `AIza${secret}`;
        const out = redactSecrets(`${pad} ${sk} ${ghp} ${aiza} ${pad}`);
        expect(out).not.toContain(sk);
        expect(out).not.toContain(ghp);
        expect(out).not.toContain(aiza);
      }),
    );
  });

  it("rejects path traversal and symlink escapes outside allowedRoot", () => {
    const root = makeTempDir("sa-root-");
    const outside = makeTempDir("sa-out-");
    const insideFile = join(root, "ok.txt");
    const outsideFile = join(outside, "secret.txt");
    writeFileSync(insideFile, "ok");
    writeFileSync(outsideFile, "secret");

    const escapeLink = join(root, "escape-link.txt");
    symlinkSync(outsideFile, escapeLink);

    expect(resolveConfinedPath(root, insideFile)).toBeTruthy();
    expect(resolveConfinedPath(root, join(root, "..", "etc", "passwd"))).toBeNull();
    expect(resolveConfinedPath(root, outsideFile)).toBeNull();
    expect(resolveConfinedPath(root, escapeLink)).toBeNull();
  });

  it("property law: conversation IDs containing slashes or .. are always rejected", () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        if (s.includes("/") || s.includes("\\") || s.includes("..")) {
          expect(isValidConversationId(s)).toBe(false);
        }
      }),
    );
  });
});
