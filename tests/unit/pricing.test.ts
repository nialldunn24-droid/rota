import { describe, expect, it } from "vitest";
import { bundleSaving, priceForBins, type RecurringRule } from "@/lib/domain/pricing";

const rules: RecurringRule[] = [
  { minBins: 1, monthlyPricePence: 1200, extraBinPence: 0 },
  { minBins: 2, monthlyPricePence: 2000, extraBinPence: 0 },
  { minBins: 3, monthlyPricePence: 2700, extraBinPence: 800 },
];

describe("subscription pricing", () => {
  it("uses tier prices from the design", () => {
    expect(priceForBins(rules, 1)).toBe(1200);
    expect(priceForBins(rules, 2)).toBe(2000);
    expect(priceForBins(rules, 3)).toBe(2700);
  });
  it("adds £8 per bin above three", () => {
    expect(priceForBins(rules, 4)).toBe(3500);
    expect(priceForBins(rules, 6)).toBe(5100);
  });
  it("shows the bundle saving", () => {
    expect(bundleSaving(rules, 2)).toBe(400);
  });
  it("rejects invalid bin counts", () => {
    expect(() => priceForBins(rules, 0)).toThrow();
    expect(() => priceForBins(rules, 11)).toThrow();
    expect(() => priceForBins(rules, 1.5)).toThrow();
    expect(() => priceForBins([], 1)).toThrow("No pricing configured");
  });
  it("is configurable: area overrides change the result", () => {
    const area = [{ minBins: 1, monthlyPricePence: 1000, extraBinPence: 500 }];
    expect(priceForBins(area, 3)).toBe(2000);
  });
});
