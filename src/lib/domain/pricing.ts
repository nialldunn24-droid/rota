import type { Pence } from "./money";

export interface RecurringRule {
  minBins: number;
  monthlyPricePence: Pence;
  extraBinPence: Pence;
}

export const MAX_BINS = 10;

/**
 * Picks the tier with the largest minBins <= bins and adds extra-bin charges.
 * Mirrors public.recurring_price(); the database is the source of truth for
 * what customers are charged, this is used for display and tests.
 */
export function priceForBins(rules: RecurringRule[], bins: number): Pence {
  if (!Number.isInteger(bins) || bins < 1 || bins > MAX_BINS) throw new Error("Choose between 1 and 10 bins");
  const rule = [...rules].filter((r) => r.minBins <= bins).sort((a, b) => b.minBins - a.minBins)[0];
  if (!rule) throw new Error("No pricing configured");
  return rule.monthlyPricePence + (bins - rule.minBins) * rule.extraBinPence;
}

/** Saving versus paying the single-bin price for every bin. */
export function bundleSaving(rules: RecurringRule[], bins: number): Pence {
  return priceForBins(rules, 1) * bins - priceForBins(rules, bins);
}
