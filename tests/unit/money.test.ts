import { describe, expect, it } from "vitest";
import { formatPence, parsePounds, platformShare, splitCommission } from "@/lib/domain/money";

describe("commission split (75/25)", () => {
  it.each([
    [1200, 900, 300], [2000, 1500, 500], [2700, 2025, 675], [9500, 7125, 2375], [1, 1, 0], [2, 1, 1], [3, 2, 1], [0, 0, 0],
  ])("gross %i -> operator %i, platform %i", (gross, op, plat) => {
    const s = splitCommission(gross, 2500);
    expect(s).toEqual({ operator: op, platform: plat });
    expect(s.operator + s.platform).toBe(gross);
  });
  it("always sums to gross for any amount and rate", () => {
    for (let g = 0; g < 5000; g += 37) for (const bps of [0, 1, 1250, 2500, 3333, 10000]) {
      const s = splitCommission(g, bps);
      expect(s.operator + s.platform).toBe(g);
      expect(s.operator).toBeGreaterThanOrEqual(0);
    }
  });
  it("rejects non-integer pence and bad rates", () => {
    expect(() => platformShare(12.5, 2500)).toThrow();
    expect(() => platformShare(100, 10001)).toThrow();
    expect(() => platformShare(100, 25.5)).toThrow();
  });
});

describe("formatting and parsing", () => {
  it("formats pence as pounds", () => {
    expect(formatPence(1200)).toBe("£12.00");
    expect(formatPence(1200, { compact: true })).toBe("£12");
    expect(formatPence(-1200)).toBe("−£12.00");
    expect(formatPence(1842000, { compact: true })).toBe("£18,420");
  });
  it("parses admin price input without floating point", () => {
    expect(parsePounds("12")).toBe(1200);
    expect(parsePounds("£12.5")).toBe(1250);
    expect(parsePounds("0.29")).toBe(29);
    expect(() => parsePounds("12.345")).toThrow();
    expect(() => parsePounds("abc")).toThrow();
  });
});
