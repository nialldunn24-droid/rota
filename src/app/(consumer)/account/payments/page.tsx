import Link from "next/link";
import { FileText } from "lucide-react";
import { Card, EmptyState, Notice } from "@/components/ui/card";
import { StatusChip } from "@/components/ui/chip";
import { nextBillingDate } from "@/components/portal/bits";
import { requireUser } from "@/lib/auth/session";
import { formatShortDate, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { getPlans } from "@/lib/services/bookings";
import { getCustomerHome } from "@/lib/services/portal";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Payments" };
const RECEIPTABLE = new Set(["confirmed", "paid_out", "refunded"]);

export default async function PaymentsPage() {
  const user = await requireUser("/account/payments");
  const home = await getCustomerHome(user.id);
  const db = await createClient();
  const [{ data: payments }, { data: mandates }, plans] = await Promise.all([
    db.from("payment_transactions").select("id,provider,amount_pence,status,charge_date,created_at,description,failure_reason,refunds(amount_pence,status)").eq("customer_id", user.id).order("created_at", { ascending: false }).limit(100),
    db.from("customer_mandates").select("id,created_at").eq("customer_id", user.id).eq("status", "active").order("created_at", { ascending: false }).limit(1), getPlans(user.id),
  ]);
  const perVisit = plans.filter((p) => p.kind === "partner" && p.status !== "requested" && p.status !== "pending_mandate");
  const active = home.subscriptions.filter((s) => s.status === "active" || s.status === "past_due");
  const failed = (payments ?? []).find((p) => p.status === "failed");
  return (
    <div className="flex max-w-[1040px] flex-col gap-8">
      <h1 className="text-[36px] font-extrabold text-racing">Payments</h1>
      {plans.some((s) => s.status === "past_due") && failed ? (
        <Notice tone="warning" title="A payment didn't go through.">We&apos;ll try again automatically in a few days. If your bank details have changed, contact {home.settings.support_email} and we&apos;ll send you a new Direct Debit link.</Notice>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        {active.map((s) => {
          const next = nextBillingDate(s.billing_day_of_month, ukToday());
          return (
            <Card key={s.id}>
              <p className="kicker !text-moss">Direct Debit</p>
              <p className="mt-2 font-display text-3xl font-extrabold text-racing">{formatPence(Number(s.monthly_price_pence))}<span className="text-base font-semibold text-muted"> a month</span></p>
              <p className="mt-1 text-muted">{(s.properties as unknown as { address_line1: string }).address_line1}{next ? ` · next on ${formatShortDate(next)}` : ""}</p>
              <p className="mt-3 text-sm text-muted">Collected by GoCardless on behalf of ROTA. Protected by the <Link className="underline" href="/legal/direct-debit-guarantee">Direct Debit Guarantee</Link>.</p>
            </Card>
          );
        })}
        {perVisit.length ? (
          <Card><p className="kicker !text-moss">After each visit</p><ul className="mt-2 divide-y divide-line">{perVisit.map((p) => <li key={p.id} className="flex justify-between gap-4 py-2"><Link className="font-semibold text-racing underline" href={p.href}>{p.name}</Link><span>{formatPence(p.priceLabel.pence)}</span></li>)}</ul></Card>
        ) : null}
        <Card><p className="kicker !text-moss">Saved payment method</p>{mandates?.length ? <p className="mt-2"><b>Direct Debit</b> set up {formatShortDate(mandates[0]!.created_at.slice(0, 10))}, held by GoCardless. New bookings use it, and you&apos;re only charged once the work is done.</p> : <p className="mt-2">None. One-off jobs can be paid by card with Stripe. We never see or store your card number.</p>}</Card>
      </div>
      <section>
        <h2 className="mb-4 text-2xl font-extrabold text-racing">History</h2>
        {payments?.length ? (
          <div tabIndex={0} role="region" aria-label="Payment history" className="relative overflow-x-auto rounded-[16px] border border-line bg-white">
            <table className="w-full min-w-[560px] text-left">
              <thead className="text-sm text-muted"><tr className="border-b border-line"><th className="px-5 py-3 font-semibold">Date</th><th className="px-5 py-3 font-semibold">Description</th><th className="px-5 py-3 font-semibold">Amount</th><th className="px-5 py-3 font-semibold">Status</th><th className="px-5 py-3"><span className="sr-only">Receipt</span></th></tr></thead>
              <tbody className="divide-y divide-line">
                {payments.map((p) => (
                  <tr key={p.id} className="min-h-14">
                    <td className="px-5 py-4 whitespace-nowrap">{formatShortDate(p.charge_date ?? p.created_at.slice(0, 10))}</td>
                    <td className="px-5 py-4">{p.description ?? (p.provider === "gocardless" ? "Direct Debit" : "Card payment")}{p.status === "failed" && p.failure_reason ? <span className="block text-sm text-error">{p.failure_reason.replace(/_/g, " ")}</span> : null}{(p.refunds as { amount_pence: number; status: string }[]).map((r, i) => <span key={i} className="block text-sm text-muted">Refund of {formatPence(Number(r.amount_pence))}: {r.status === "succeeded" ? "sent" : r.status === "failed" ? "didn't go through, we're on it" : "on its way"}</span>)}</td>
                    <td className="px-5 py-4 font-semibold tabular-nums">{formatPence(Number(p.amount_pence))}</td>
                    <td className="px-5 py-4"><StatusChip status={p.status} /></td>
                    <td className="px-5 py-4 text-right">{RECEIPTABLE.has(p.status) ? <a href={`/account/payments/${p.id}/receipt`} className="inline-flex min-h-12 items-center gap-1.5 font-semibold text-racing underline-offset-4 hover:underline" target="_blank" rel="noopener"><FileText className="size-4" aria-hidden />Receipt</a> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title="No payments yet">Payments, receipts and refunds appear here.</EmptyState>}
      </section>
    </div>
  );
}
