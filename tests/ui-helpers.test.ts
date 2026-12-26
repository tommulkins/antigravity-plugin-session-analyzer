import { describe, expect, it } from "vitest";
import { resolveHoveredIndex } from "../src/ui/components/Sparkline.js";
import { fmtDate, fmtDateFull, parseDate } from "../src/ui/format.js";

describe("date formatting helpers", () => {
  it("parses SQLite/Go space-separated microsecond timestamps reliably", () => {
    const d = parseDate("2026-12-26 15:05:21.183616+00:00");
    expect(d).not.toBeNull();
    expect(d?.toISOString()).toBe("2026-12-26T15:05:21.183Z");
    expect(fmtDate("2026-12-26 15:05:21.183616+00:00")).not.toBe("—");
    expect(fmtDateFull("2026-12-26 15:05:21.183616+00:00")).not.toBe("");
  });

  it("parses standard ISO-8601 timestamps", () => {
    const d = parseDate("2026-12-25T22:08:29.962Z");
    expect(d).not.toBeNull();
    expect(d?.toISOString()).toBe("2026-12-25T22:08:29.962Z");
  });

  it("treats empty, invalid, and zero-time sentinel timestamps as missing", () => {
    expect(parseDate("")).toBeNull();
    expect(parseDate(null)).toBeNull();
    expect(parseDate(undefined)).toBeNull();
    expect(parseDate("0001-01-01 00:00:00+00:00")).toBeNull();
    expect(parseDate("not-a-date")).toBeNull();
    expect(fmtDate("0001-01-01 00:00:00+00:00")).toBe("—");
    expect(fmtDateFull("0001-01-01 00:00:00+00:00")).toBe("");
  });
});

describe("Sparkline resolveHoveredIndex", () => {
  const layout = {
    width: 800,
    padLeft: 46,
    padRight: 14,
    padTop: 12,
    baselineY: 126,
  };

  it("maps pointer X inside plot area accurately to nearest turn index", () => {
    // Plot spans x = 46..786 (plotW = 740), 11 points -> 74px per step.
    expect(resolveHoveredIndex(46, 60, layout, 11)).toBe(0);
    expect(resolveHoveredIndex(46 + 74, 60, layout, 11)).toBe(1);
    expect(resolveHoveredIndex(46 + 370, 60, layout, 11)).toBe(5);
    expect(resolveHoveredIndex(786, 60, layout, 11)).toBe(10);
  });

  it("returns null when pointer is outside plot bounds (axis margins)", () => {
    expect(resolveHoveredIndex(10, 60, layout, 11)).toBeNull();
    expect(resolveHoveredIndex(798, 60, layout, 11)).toBeNull();
    expect(resolveHoveredIndex(200, 2, layout, 11)).toBeNull();
    expect(resolveHoveredIndex(200, 140, layout, 11)).toBeNull();
  });

  it("returns null when fewer than 2 points exist", () => {
    expect(resolveHoveredIndex(200, 60, layout, 1)).toBeNull();
    expect(resolveHoveredIndex(200, 60, layout, 0)).toBeNull();
  });
});
