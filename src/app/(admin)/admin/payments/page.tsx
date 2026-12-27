import { randomUUID } from "node:crypto";
import Link from "next/link";
import { Flash, Kpi, PageHead, Panel, Table, btnLink, btnPrimary, btnSecondary, inputCls, td } from "@/components/admin/ui";
import { Chip, StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { lastSundayOnOrBefore, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { isConfigured } from "@/lib/env";
import { getFinanceSummary, isMonth } from "@/lib/services/finance";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { cn } from "@/lib/utils";
import { requestRefund, retryFailedPayment, runWeeklyPayouts } from "./actions";

export const metadata = { title: "Finance" };
export const dynamic = "force-dynamic";

const shiftMonth = (m: string, by: number) => {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, mo - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const shortDate = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London" }).format(new Date(iso));

export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireRole(["admin", "finance"], "/admin/payments");
  const sp = await searchParams;
  const thisMonth = ukToday().slice(0, 7);
  const month = isMonth(sp.month) ? sp.month : thisMonth;
  const db = await createClient();
  const [f, failedDd, settings] = await Promise.all([getFinanceSummary(db, month),
    must(db.from("payment_transactions").select("id,amount_pence,created_at,description,failure_reason,customer_id, customer_profiles(profiles(full_name))").eq("provider", "gocardless").eq("status", "failed").order("created_at", { ascending: false }).limit(20)), must(db.from("platform_settings").select("commission_bps").single())]);
  const pct = settings.commission_bps / 100;
  const stripeReady = isConfigured("stripeConnect");
  const flowTotal = f.totals.operatorEarnings + f.totals.commission;
  const opsShare = flowTotal ? (f.totals.operatorEarnings / flowTotal) * 100 : 100 - pct;
  const toReview = f.checks.flatMap((c) => c.status === "ok" ? [] : c.items);

  return (
    <>
      <PageHead
        kicker={<span className="flex items-center gap-2">
          <Link href={`?month=${shiftMonth(month, -1)}`} className={btnLink} aria-label="Previous month">‹</Link>
          {f.label} · GBP
          {month < thisMonth ? <Link href={`?month=${shiftMonth(month, 1)}`} className={btnLink} aria-label="Next month">›</Link> : null}
        </span>}
        title="Finance"
        actions={<>
          <a href={`/admin/payments/export?month=${month}`} className={btnSecondary} download>Export CSV</a>
          <a href="#payouts" className={btnPrimary}>Run weekly payouts</a>
        </>}
      />
      <Flash ok={sp.ok} error={sp.error} />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Kpi label="Customer payments" value={formatPence(f.totals.payments, { compact: true })} note={`${f.totals.paymentCount} collected`} />
        <Kpi label={"ROTA commission"} value={formatPence(f.totals.commission, { compact: true })} note="On completed jobs" />
        <Kpi label={"Partner earnings"} value={formatPence(f.totals.operatorEarnings, { compact: true })} note="On completed jobs" />
        <Kpi label="Refunds" value={formatPence(f.totals.refunds, { compact: true })} tone={f.totals.refunds ? "warn" : "muted"} />
        <Kpi label="Failed Direct Debits" value={formatPence(f.totals.failedDd, { compact: true })} note={f.totals.failedDdCount ? `${f.totals.failedDdCount} payment${f.totals.failedDdCount === 1 ? "" : "s"}` : "None"} tone={f.totals.failedDdCount ? "bad" : "good"} />
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.6fr_1fr]">
        <Panel title="Operator payouts">
          <p className="-mt-2 mb-3 text-sm text-muted">Transfers settle weekly for jobs completed by Sunday. Pending is everything not yet transferred, from any month.</p>
          <Table head={["Partner", "Earned", "Paid", "Pending", "Account"]} empty="No partner earnings this month.">
            {f.operators.map((o) => (
              <tr key={o.id}>
                <td className={td}><Link href={`/admin/operators/${o.id}`} className="font-semibold text-racing hover:underline">{o.name}</Link></td>
                <td className={td}>{formatPence(o.earned)}</td>
                <td className={td}>{formatPence(o.paid)}</td>
                <td className={td}>{formatPence(o.pending)}</td>
                <td className={td}>{o.account === "connected" ? <span className="font-semibold text-success">Connected</span> : o.account === "verify" ? <span className="font-semibold text-[#7A4A00]">Verify bank</span> : <span className="text-muted">Not set up</span>}</td>
              </tr>
            ))}
          </Table>
        </Panel>

        <div className="grid content-start gap-5">
          <Panel title="Reconciliation">
            <ul className="divide-y divide-line">
              {f.checks.map((c) => (
                <li key={c.key} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span>{c.label}</span>
                  <span className={cn("font-semibold", c.status === "ok" ? "text-success" : c.status === "warn" ? "text-[#7A4A00]" : "text-error")}>{c.status === "ok" && !c.summary.startsWith("✓") ? `✓ ${c.summary}` : c.summary}</span>
                </li>
              ))}
            </ul>
            {toReview.length ? (
              <div className="mt-3 rounded-[12px] border border-warning/40 bg-[#FDF3E1] p-3 text-sm">
                <p className="font-semibold text-[#7A4A00]">{toReview.length} item{toReview.length === 1 ? "" : "s"}:</p>
                <ul className="mt-1 list-disc pl-5">{toReview.slice(0, 8).map((i) => <li key={i}>{i}</li>)}</ul>
              </div>
            ) : null}
          </Panel>
          <Panel title={`Money flow, ${f.label.split(" ")[0]}`}>
            <div className="flex h-10 overflow-hidden rounded-[10px] text-sm font-semibold" role="img" aria-label={`Operators ${formatPence(f.totals.operatorEarnings)}, Rota ${formatPence(f.totals.commission)}`}>
              <div className="flex items-center bg-racing px-3 text-white" style={{ width: `${opsShare}%` }}>Partners {formatPence(f.totals.operatorEarnings, { compact: true })}</div>
              <div className="flex flex-1 items-center justify-end bg-zest px-3 text-racing">Rota {formatPence(f.totals.commission, { compact: true })}</div>
            </div>
            <p className="mt-2 text-xs text-muted">Before Stripe and GoCardless fees, which are charged by the providers and not shown here.</p>
          </Panel>
        </div>
      </div>

      {failedDd.length ? (
        <Panel title="Failed Direct Debits"><Table head={["Customer", "For", "Amount", "Reason", ""]}>
          {failedDd.map((p) => <tr key={p.id}><td className={td}><Link className={btnLink} href={`/admin/customers/${p.customer_id}`}>{(p.customer_profiles as unknown as { profiles: { full_name: string } | null } | null)?.profiles?.full_name}</Link></td><td className={td}>{p.description ?? "Payment"}, {shortDate(p.created_at)}</td><td className={td}>{formatPence(Number(p.amount_pence))}</td><td className={td}>{p.failure_reason?.replace(/_/g, " ") ?? "–"}</td><td className={td}><form action={retryFailedPayment}><input type="hidden" name="payment" value={p.id} /><button className={btnLink}>Retry</button></form></td></tr>)}
        </Table></Panel>
      ) : null}

      <Panel title="Recent transfers and refunds">
        <Table head={["Reference", "Type", "Amount", "Date", "Status"]} empty="No transfers or refunds this month.">
          {f.recent.map((r) => (
            <tr key={r.id}>
              <td className={td}><span className="font-mono text-[13px]">{r.ref}</span> · {r.who}</td>
              <td className={td}>{r.kind === "transfer" ? "Payout" : "Refund"}</td>
              <td className={cn(td, r.amount < 0 && "text-error")}>{formatPence(r.amount, { signed: r.amount < 0 })}</td>
              <td className={td}>{shortDate(r.date)}</td>
              <td className={td}>{r.status === "review" && r.reviewHref ? <Link href={r.reviewHref} className={btnLink}>Review</Link> : r.status === "failed" ? <Chip tone="failed">Failed</Chip> : <StatusChip status={r.kind === "transfer" && r.status === "created" ? "in_transit" : r.status} />}</td>
            </tr>
          ))}
        </Table>
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <div id="payouts" className="scroll-mt-6">
        <Panel title="Run weekly payouts" className="h-full">
          <p className="text-sm text-muted">
            Pays every connected partner their available earnings for jobs completed up to Sunday {lastSundayOnOrBefore(ukToday())},
            once the customer payment behind each job has been confirmed. Each partner gets one Stripe transfer; running it twice
            cannot pay anyone twice.
          </p>
          {stripeReady ? (
            <form action={runWeeklyPayouts} className="mt-4 flex flex-wrap items-center gap-3">
              <input type="hidden" name="month" value={month} />
              <label className="flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" name="confirm" value="yes" required className="size-5 accent-[#0E3B2E]" /> I have checked the reconciliation above</label>
              <button className={btnPrimary}>Run payouts now</button>
            </form>
          ) : (
            <p className="mt-4 rounded-[12px] border border-line bg-chalk p-3 text-sm"><strong>Stripe Connect is not configured.</strong> Add STRIPE_SECRET_KEY and the Connect webhook secret to enable payouts. No transfers are simulated.</p>
          )}
        </Panel>
        </div>

        <Panel title="Refund a payment">
          <p className="-mt-2 mb-3 text-sm text-muted">The refund is sent to Stripe or GoCardless. It is booked, and the partner&apos;s share reversed, when the provider confirms it.</p>
          {f.refundable.length ? (
            <form action={requestRefund} className="grid gap-3 text-sm">
              <input type="hidden" name="month" value={month} />
              <input type="hidden" name="request_id" value={randomUUID()} />
              <label className="grid gap-1 font-medium">Payment
                <select name="payment" required className={inputCls}>
                  {f.refundable.map((p) => <option key={p.id} value={p.id}>{p.date} · {p.who} · {formatPence(p.amount)}{p.refunded ? ` (${formatPence(p.refunded)} refunded)` : ""} · {p.provider === "gocardless" ? "Direct Debit" : "Card"}</option>)}
                </select>
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 font-medium">Amount (£)<input name="amount" inputMode="decimal" required placeholder="12.00" className={inputCls} /></label>
                <label className="grid gap-1 font-medium">Job ID for a plan payment (optional)<input name="job" placeholder="One-offs are linked automatically" className={inputCls} /></label>
              </div>
              <label className="grid gap-1 font-medium">Reason<input name="reason" required minLength={3} maxLength={200} className={inputCls} placeholder="Job failed: bins not out" /></label>
              <div><button className={btnSecondary}>Request refund</button></div>
            </form>
          ) : <p className="text-sm text-muted">No refundable payments collected this month.</p>}
        </Panel>
      </div>
    </>
  );
}
