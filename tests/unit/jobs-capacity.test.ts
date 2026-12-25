import { describe, expect, it } from "vitest";
import { assertTransition, canTransition, isFinished } from "@/lib/domain/jobs";
import { bookableCapacity, capacityState, firstAvailableDate, utilisation } from "@/lib/domain/capacity";

describe("job state transitions", () => {
  it("allows the operator flow", () => {
    expect(canTransition("scheduled", "in_progress")).toBe(true);
    expect(canTransition("in_progress", "completed")).toBe(true);
    expect(canTransition("in_progress", "failed")).toBe(true);
  });
  it("never re-opens a completed job (no duplicate completion)", () => {
    for (const to of ["scheduled", "in_progress", "completed", "failed", "skipped", "cancelled"] as const) {
      expect(canTransition("completed", to)).toBe(false);
    }
    expect(() => assertTransition("completed", "completed")).toThrow();
  });
  it("cannot skip work already started", () => {
    expect(canTransition("in_progress", "skipped")).toBe(false);
  });
  it("knows finished states", () => {
    expect(isFinished("completed")).toBe(true);
    expect(isFinished("scheduled")).toBe(false);
  });
});

describe("route capacity", () => {
  it("holds back a 15% buffer", () => {
    expect(bookableCapacity(22, 1500)).toBe(18);
    expect(bookableCapacity(64, 1500)).toBe(54);
    expect(bookableCapacity(0, 1500)).toBe(0);
  });
  it("reports utilisation states", () => {
    expect(utilisation(60, 64)).toBe(94);
    expect(capacityState(60, 64)).toBe("near");
    expect(capacityState(64, 64)).toBe("full");
    expect(capacityState(10, 64)).toBe("ok");
  });
  it("finds the first route day with space within four weekly slots", () => {
    const booked: Record<string, number> = { "2026-12-29": 18, "2027-01-05": 18 };
    const d = firstAvailableDate({ today: "2026-12-21", leadDays: 2, weekday: 2, bookable: 18, bookedOn: (x) => booked[x] ?? 0 });
    expect(d).toBe("2027-01-12");
  });
  it("returns null when all four slots are full (waitlist)", () => {
    expect(firstAvailableDate({ today: "2026-12-21", leadDays: 2, weekday: 2, bookable: 5, bookedOn: () => 5 })).toBeNull();
  });
});
