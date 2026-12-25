/** All money is integer pence. Never use floating point for currency. */
export type Pence = number;

export function assertPence(v: number): asserts v is Pence {
  if (!Number.isSafeInteger(v)) throw new Error(`Expected integer pence, received ${v}`);
}

/** Platform share in pence, rounding half up. Mirrors public.platform_share(). */
export function platformShare(gross: Pence, commissionBps: number): Pence {
  assertPence(gross);
  if (!Number.isInteger(commissionBps) || commissionBps < 0 || commissionBps > 10000) {
    throw new Error("commission must be 0-10000 basis points");
  }
  return Math.floor((gross * commissionBps + 5000) / 10000);
}

/** Splits a job's gross value. The operator receives the remainder so shares always sum to gross. */
export function splitCommission(gross: Pence, commissionBps: number): { operator: Pence; platform: Pence } {
  const platform = platformShare(gross, commissionBps);
  return { operator: gross - platform, platform };
}

const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const gbpWhole = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 });

/** £12.00; whole pounds drop the pence when `compact` is set (£12). */
export function formatPence(p: Pence, opts: { compact?: boolean; signed?: boolean } = {}): string {
  assertPence(p);
  const abs = Math.abs(p);
  const s = opts.compact && abs % 100 === 0 ? gbpWhole.format(abs / 100) : gbp.format(abs / 100);
  if (p < 0) return `−${s}`;
  return opts.signed && p > 0 ? `+${s}` : s;
}

/** Parses "12.34" / "£12" into pence, for admin price inputs. */
export function parsePounds(input: string): Pence {
  const m = /^\s*£?\s*(\d{1,6})(?:\.(\d{1,2}))?\s*$/.exec(input);
  if (!m) throw new Error("Enter an amount like 12.50");
  return Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
}
