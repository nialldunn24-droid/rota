import { addDays, diffDays, ukWallClockToInstant, type ISODate } from "./dates";

/** Start of the service day; customers leave bins out by 8am. */
export const SERVICE_DAY_START = "08:00";

/**
 * Physical service cycle: anchor + n * interval (28 days by default).
 * Billing is monthly and independent of this cycle.
 */
export function cycleDate(anchor: ISODate, intervalDays: number, cycleIndex: number): ISODate {
  if (intervalDays < 1) throw new Error("interval must be positive");
  return addDays(anchor, cycleIndex * intervalDays);
}

/** Service dates from `from` (inclusive) to `to` (inclusive). */
export function cycleDatesBetween(anchor: ISODate, intervalDays: number, from: ISODate, to: ISODate): { index: number; date: ISODate }[] {
  const out: { index: number; date: ISODate }[] = [];
  const start = Math.max(0, Math.ceil(diffDays(from, anchor) / intervalDays));
  for (let i = start; ; i++) {
    const date = cycleDate(anchor, intervalDays, i);
    if (date > to) break;
    if (date >= from) out.push({ index: i, date });
  }
  return out;
}

export function nextServiceDate(anchor: ISODate, intervalDays: number, today: ISODate): ISODate {
  return cycleDatesBetween(anchor, intervalDays, today, addDays(today, intervalDays))[0]!.date;
}

/** Last moment a clean can be skipped. Mirrors public.skip_job(). */
export function skipCutoff(serviceDate: ISODate, cutoffHours: number): Date {
  return new Date(ukWallClockToInstant(serviceDate, SERVICE_DAY_START).getTime() - cutoffHours * 3600_000);
}

export type SkipDecision =
  | { allowed: true; skipsRemaining: number }
  | { allowed: false; reason: "not_skippable" | "cutoff_passed" | "limit_reached"; message: string };

export function canSkip(input: {
  jobStatus: string; jobType: string; serviceDate: ISODate; now: Date;
  cutoffHours: number; maxSkipsPerYear: number; skipsUsedLast12Months: number;
}): SkipDecision {
  if (input.jobType !== "subscription_clean" || input.jobStatus !== "scheduled") {
    return { allowed: false, reason: "not_skippable", message: "This clean can't be skipped." };
  }
  if (input.now >= skipCutoff(input.serviceDate, input.cutoffHours)) {
    return { allowed: false, reason: "cutoff_passed", message: `Skips close ${input.cutoffHours} hours before the clean.` };
  }
  if (input.skipsUsedLast12Months >= input.maxSkipsPerYear) {
    return { allowed: false, reason: "limit_reached", message: `You've used all ${input.maxSkipsPerYear} skips for this year.` };
  }
  return { allowed: true, skipsRemaining: input.maxSkipsPerYear - input.skipsUsedLast12Months - 1 };
}
