import { addDays, nextWeekdayOnOrAfter, type ISODate } from "./dates";

/** Capacity after holding back a buffer for re-cleans and reschedules. Mirrors public.route_bookable_capacity(). */
export function bookableCapacity(dailyCapacity: number, bufferBps: number): number {
  return Math.floor((dailyCapacity * (10000 - bufferBps)) / 10000);
}

export function utilisation(booked: number, capacity: number): number {
  return capacity <= 0 ? 0 : Math.round((booked / capacity) * 100);
}

export type CapacityState = "ok" | "near" | "full";
export function capacityState(booked: number, capacity: number): CapacityState {
  const u = utilisation(booked, capacity);
  return u >= 100 ? "full" : u >= 90 ? "near" : "ok";
}

/**
 * First route date with space. Each of the next 4 weekly slots is a distinct
 * position in the 28-day cycle. Mirrors public.check_availability().
 */
export function firstAvailableDate(opts: {
  today: ISODate; leadDays: number; weekday: number; bookable: number; bookedOn: (d: ISODate) => number;
}): ISODate | null {
  const first = nextWeekdayOnOrAfter(addDays(opts.today, opts.leadDays), opts.weekday);
  for (let i = 0; i < 4; i++) {
    const d = addDays(first, i * 7);
    if (opts.bookedOn(d) < opts.bookable) return d;
  }
  return null;
}
