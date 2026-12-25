import { describe, expect, it } from "vitest";
import { canSkip, cycleDate, cycleDatesBetween, nextServiceDate, skipCutoff } from "@/lib/domain/schedule";
import { addDays, formatDay, isoWeekday, nextWeekdayOnOrAfter, ukToday, ukWallClockToInstant } from "@/lib/domain/dates";

describe("28-day service interval", () => {
  it("places each clean 28 days apart", () => {
    expect(cycleDate("2026-09-04", 28, 0)).toBe("2026-09-04");
    expect(cycleDate("2026-09-04", 28, 1)).toBe("2026-10-02");
    expect(cycleDate("2026-09-04", 28, 13)).toBe("2027-09-03");
  });
  it("gives 13 cleans in a year, independent of 12 monthly payments", () => {
    expect(cycleDatesBetween("2026-01-06", 28, "2026-01-06", "2026-12-31")).toHaveLength(13);
  });
  it("finds the next clean on or after today", () => {
    expect(nextServiceDate("2026-09-04", 28, "2026-09-05")).toBe("2026-10-02");
    expect(nextServiceDate("2026-09-04", 28, "2026-10-02")).toBe("2026-10-02");
  });
  it("keeps the weekday across cycles", () => {
    for (let i = 0; i < 20; i++) expect(isoWeekday(cycleDate("2026-09-03", 28, i))).toBe(4);
  });
});

describe("UK dates", () => {
  it("formats like the design", () => { expect(formatDay("2026-09-04")).toBe("Fri 4 Sep"); });
  it("finds the next route weekday", () => {
    expect(nextWeekdayOnOrAfter("2026-12-21", 2)).toBe("2026-12-22");
    expect(nextWeekdayOnOrAfter("2026-12-22", 2)).toBe("2026-12-22");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("converts UK wall clock in winter (GMT) and summer (BST)", () => {
    expect(ukWallClockToInstant("2026-01-15", "08:00").toISOString()).toBe("2026-01-15T08:00:00.000Z");
    expect(ukWallClockToInstant("2026-07-15", "08:00").toISOString()).toBe("2026-07-15T07:00:00.000Z");
  });
  it("uses the UK calendar day near midnight", () => {
    expect(ukToday(new Date("2026-07-15T23:30:00Z"))).toBe("2026-07-16");
    expect(ukToday(new Date("2026-01-15T23:30:00Z"))).toBe("2026-01-15");
  });
});

describe("skip-clean cutoff rules", () => {
  const base = { jobStatus: "scheduled", jobType: "subscription_clean", serviceDate: "2026-09-18", cutoffHours: 48, maxSkipsPerYear: 2, skipsUsedLast12Months: 0 };
  it("cutoff is 48h before 8am on the clean day", () => {
    expect(skipCutoff("2026-09-18", 48).toISOString()).toBe("2026-09-16T07:00:00.000Z");
  });
  it("allows a skip before the cutoff", () => {
    expect(canSkip({ ...base, now: new Date("2026-09-16T06:59:00Z") })).toEqual({ allowed: true, skipsRemaining: 1 });
  });
  it("refuses at or after the cutoff", () => {
    const d = canSkip({ ...base, now: new Date("2026-09-16T07:00:00Z") });
    expect(d.allowed).toBe(false);
    expect(d.allowed === false && d.reason).toBe("cutoff_passed");
  });
  it("refuses once the yearly allowance is used", () => {
    const d = canSkip({ ...base, skipsUsedLast12Months: 2, now: new Date("2026-09-01T00:00:00Z") });
    expect(d.allowed === false && d.reason).toBe("limit_reached");
  });
  it("refuses one-off jobs and jobs not scheduled", () => {
    expect(canSkip({ ...base, jobType: "one_off", now: new Date("2026-09-01") }).allowed).toBe(false);
    expect(canSkip({ ...base, jobStatus: "completed", now: new Date("2026-09-01") }).allowed).toBe(false);
  });
});
