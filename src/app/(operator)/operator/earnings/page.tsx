import { OpBar } from "@/components/operator/bar";
import { requireRole } from "@/lib/auth/session";
import { formatDay, formatShortDate } from "@/lib/domain/dates";
import { formatPence, splitCommission } from "@/lib/domain/money";
import { getEarnings } from "@/lib/services/operator";

export const metadata = { title: "Earnings" };
export const dynamic = "force-dynamic";

const PAYOUT_STATUS: Record<string, string> = { pending: "on its way", in_transit: "on its way", paid: "paid", failed: "failed", canceled: "cancelled" };

const EARNING_STATUS: Record<string, string> = { pending: "Pending", available: "Ready for next payout", transferring: "On its way", transferred: "Paid out", reversed: "Reversed" };

export default async function EarningsPage() {
  const user = await requireRole("operator", "/operator/earnings");
  const e = await getEarnings(user.id);
  const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 1 : 0)}%`;
  const ex = e.example;
  const split = ex ? splitCommission(Number(ex.gross_pence), ex.commission_bps) : null;
  const last = e.payouts[0];
  return (
    <>
      <OpBar title="Earnings" />
      <div className="flex flex-col gap-3 p-4">
        <div className="rounded-[20px] bg-racing p-4">
          <p className="text-[15px] text-[#C9D8CF]">This week (Mon–Sun)</p>
          <p className="font-display text-[52px] font-extrabold leading-none text-zest">{formatPence(e.week)}</p>
        </div>
        <dl className="rounded-[20px] bg-racing px-4">
          {[["Today", formatPence(e.today)], ["Jobs done", String(e.jobsThisWeek)], ["Pending", formatPence(e.pending)], ["Paid", formatPence(e.paid)]].map(([k, v], i, a) => (
            <div key={k} className={`flex justify-between py-3 text-lg ${i < a.length - 1 ? "border-b border-moss" : ""}`}><dt>{k}</dt><dd className="font-bold">{v}</dd></div>
          ))}
        </dl>
        <section className="rounded-[20px] bg-racing p-4" aria-labelledby="how">
          <h2 id="how" className="mb-1 font-display text-xl font-extrabold">How you&apos;re paid</h2>
          {ex && split ? (
            <dl>
              <div className="flex justify-between border-b border-moss py-3 text-lg"><dt>Job value ({ex.jobs?.bin_count} {ex.jobs?.bin_count === 1 ? "bin" : "bins"})</dt><dd>{formatPence(Number(ex.gross_pence))}</dd></div>
              <div className="flex justify-between border-b border-moss py-3 text-lg"><dt>ROTA commission {pct(ex.commission_bps)}</dt><dd>−{formatPence(split.platform)}</dd></div>
              <div className="flex justify-between py-3 text-lg font-bold text-zest"><dt>You earn {pct(10000 - ex.commission_bps)}</dt><dd>{formatPence(split.operator)}</dd></div>
            </dl>
          ) : <p className="text-lg">ROTA&apos;s standard commission is {pct(e.commissionBps)}. Your rate for each job is shown before you accept it, and doesn&apos;t change afterwards.</p>}
          <p className="mt-2 text-[15px] text-[#C9D8CF]">Each completed job is added once. Payouts go to your bank through Stripe every Friday.</p>
        </section>
        {e.transactions.length ? (
          <section className="rounded-[20px] bg-racing p-4" aria-labelledby="tx"><h2 id="tx" className="font-display text-xl font-extrabold">Job by job</h2>
            <ul>{e.transactions.map((t, i) => <li key={i} className="border-b border-moss py-3 last:border-0">
              <p className="flex justify-between gap-3 text-lg font-bold"><span>{t.jobs?.service_products?.name ?? "Job"}</span><span className={t.status === "reversed" ? "line-through" : ""}>{formatPence(Number(t.operator_share_pence))}</span></p>
              <p className="flex justify-between gap-3 text-[15px] text-[#C9D8CF]"><span>{t.jobs ? formatDay(t.jobs.service_date) : ""} · {EARNING_STATUS[t.status] ?? t.status}</span><span>{formatPence(Number(t.gross_pence))} less {pct(t.commission_bps)}</span></p></li>)}</ul></section>
        ) : null}
        {last ? (
          <div className="rounded-[20px] bg-racing p-4">
            <p className="text-sm font-semibold uppercase tracking-wide text-[#C9D8CF]">Last payout</p>
            <p className="mt-1 text-lg">{formatPence(Number(last.amount_pence))} · {last.arrival_date ? formatDay(last.arrival_date) : formatShortDate(last.created_at.slice(0, 10))}{last.bank_last4 ? ` · to ••${last.bank_last4}` : ""} · {PAYOUT_STATUS[last.status] ?? last.status}</p>
          </div>
        ) : null}
        {!e.account?.payouts_enabled ? (
          <a href="/operator/profile#payouts" className="flex min-h-16 items-center justify-center rounded-[16px] bg-zest text-lg font-bold text-racing-dark">Set up payouts to get paid</a>
        ) : null}
      </div>
    </>
  );
}
