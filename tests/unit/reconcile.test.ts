import { describe, expect, it } from "vitest";
import { csvField, earningsVsLedger, ledgerBalanceCheck, paymentsVsLedger, refundsCheck, transfersCheck, type ReconEntry } from "@/lib/domain/reconcile";
import { lastSundayOnOrBefore } from "@/lib/domain/dates";

const entry = (o: Partial<ReconEntry>): ReconEntry => ({ account: "customer_revenue", amount_pence: 0, entry_group: "g", memo: null, payment_transaction_id: null, earning_id: null, transfer_id: null, ...o });

describe("reconciliation", () => {
  it("matches settled payments to customer revenue and flags gaps", () => {
    const payments = [
      { id: "p1", provider: "gocardless" as const, amount_pence: 1800, status: "confirmed", ref: "PM1" },
      { id: "p2", provider: "gocardless" as const, amount_pence: 2400, status: "paid_out", ref: "PM2" },
      { id: "p3", provider: "gocardless" as const, amount_pence: 999, status: "failed", ref: "PM3" },
    ];
    const ok = paymentsVsLedger("gocardless", "GC", payments, [entry({ payment_transaction_id: "p1", amount_pence: -1800 }), entry({ payment_transaction_id: "p2", amount_pence: -2400 })]);
    expect(ok.status).toBe("ok");
    expect(ok.summary).toContain("2");
    const bad = paymentsVsLedger("gocardless", "GC", payments, [entry({ payment_transaction_id: "p1", amount_pence: -1800 })]);
    expect(bad.status).toBe("bad");
    expect(bad.items[0]).toContain("PM2");
  });

  it("only counts accrual postings for earnings", () => {
    const earnings = [{ id: "e1", operator_share_pence: 1500, job_ref: "J1" }];
    const accrual = entry({ account: "operator_payable", memo: "earning_accrued", earning_id: "e1", amount_pence: -1500 });
    expect(earningsVsLedger(earnings, [accrual]).status).toBe("ok");
    const reversalOnly = entry({ account: "operator_payable", memo: "earning_reversed", earning_id: "e1", amount_pence: 1500 });
    expect(earningsVsLedger(earnings, [reversalOnly]).status).toBe("bad");
  });

  it("flags unbalanced postings", () => {
    const balanced = [entry({ entry_group: "a", amount_pence: 100 }), entry({ entry_group: "a", amount_pence: -100 })];
    expect(ledgerBalanceCheck(balanced).status).toBe("ok");
    expect(ledgerBalanceCheck([...balanced, entry({ entry_group: "b", amount_pence: 5 })]).items).toHaveLength(1);
  });

  it("reports transfers and refunds needing review", () => {
    const t = transfersCheck([{ id: "t1", status: "created", amount_pence: 100, ref: "a" }, { id: "t2", status: "failed", amount_pence: 200, ref: "b" }]);
    expect(t.status).toBe("warn");
    expect(t.summary).toBe("1 in transit, 1 failed");
    const r = refundsCheck([{ id: "r1", job_id: "j", operator_reversal_done: false, amount_pence: 1200, ref: "RF" }, { id: "r2", job_id: null, operator_reversal_done: false, amount_pence: 1, ref: "X" }]);
    expect(r.summary).toBe("1 to review");
  });
});

describe("csv", () => {
  it("quotes and neutralises formulas", () => {
    expect(csvField('a,"b"')).toBe('"a,""b"""');
    expect(csvField("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvField(-1200)).toBe("-1200");
    expect(csvField(null)).toBe("");
  });
});

describe("payout period", () => {
  it("ends on the previous Sunday", () => {
    expect(lastSundayOnOrBefore("2026-12-21")).toBe("2026-12-20"); // Monday
    expect(lastSundayOnOrBefore("2026-12-20")).toBe("2026-12-20"); // Sunday
    expect(lastSundayOnOrBefore("2026-12-26")).toBe("2026-12-20"); // Saturday
  });
});

import { isoToLondonLocal, londonLocalToIso } from "@/lib/domain/dates";
describe("UK local times", () => {
  it("handles GMT and BST", () => {
    expect(londonLocalToIso("2026-12-24T09:30")).toBe("2026-12-24T09:30:00.000Z");
    expect(londonLocalToIso("2026-07-01T09:30")).toBe("2026-07-01T08:30:00.000Z");
    expect(isoToLondonLocal("2026-07-01T08:30:00.000Z")).toBe("2026-07-01T09:30");
    expect(londonLocalToIso("nope")).toBeNull();
  });
});
