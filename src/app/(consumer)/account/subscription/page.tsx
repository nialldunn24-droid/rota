import { Card, EmptyState, Notice } from "@/components/ui/card";
import { StatusChip } from "@/components/ui/chip";
import { SectionTitle, nextBillingDate } from "@/components/portal/bits";
import { AccessForm, CancelPlan, ChangeBins, SkipButton } from "@/components/portal/controls";
import { requireUser } from "@/lib/auth/session";
import { canSkip } from "@/lib/domain/schedule";
import { formatDay, formatShortDate, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { getCustomerHome, getSubscriptionDetail } from "@/lib/services/portal";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Your plan" };

export default async function SubscriptionPage({ searchParams }: { searchParams: Promise<{ sub?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser("/account/subscription");
  const home = await getCustomerHome(user.id);
  const sub = home.subscriptions.find((s) => s.id === sp.sub) ?? home.subscriptions[0];
  if (!sub) return <EmptyState title="No bin round">You don&apos;t have a bin cleaning round right now. Your other services are under My services.</EmptyState>;
  const prop = sub.properties as unknown as { id: string; address_line1: string; address_line2: string | null; town: string | null; postcode: string; service_area_id: string };
  const db = await createClient();
  const [detail, prices] = await Promise.all([
    getSubscriptionDetail(sub.id),
    db.from("service_areas").select("sector").eq("id", prop.service_area_id).single()
      .then(async ({ data }) => (await db.rpc("price_table", { p_sector: data?.sector ?? "" })).data as unknown as { bins: number; monthly_price_pence: number }[] | null),
  ]);
  const priceList = Object.fromEntries((prices ?? []).map((r) => [Number(r.bins), Number(r.monthly_price_pence)]));
  const today = ukToday();
  const next = nextBillingDate(sub.billing_day_of_month, today);
  const s = home.settings;
  // Offer the skip on the first clean that is still open; if none is, the next one says why.
  const now = new Date(), skippable = (j: (typeof detail.upcoming)[number]) => canSkip({ jobStatus: j.status, jobType: j.job_type, serviceDate: j.service_date, now, cutoffHours: s.skip_cutoff_hours, maxSkipsPerYear: s.max_skips_per_year, skipsUsedLast12Months: detail.skipsUsed });
  const skipAt = Math.max(0, detail.upcoming.findIndex((j) => skippable(j).allowed));
  return (
    <div className="flex max-w-[1040px] flex-col gap-8">
      <div className="flex flex-wrap items-center gap-3"><h1 className="text-[36px] font-extrabold text-racing">Wheelie bin cleaning</h1><StatusChip status={sub.status} /></div>
      {sub.status === "pending_mandate" ? <Notice tone="info">We&apos;re waiting for your Direct Debit to be confirmed. This usually takes a minute.</Notice> : null}
      {sub.status === "past_due" ? <Notice tone="warning">Your last payment failed. Cleans continue while we retry; see Payments for details.</Notice> : null}
      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <Card>
          <p className="kicker !text-moss">Bin cleaning · every {s.service_interval_days} days</p>
          <p className="mt-2 font-display text-[44px] font-extrabold leading-none text-racing">{formatPence(Number(sub.monthly_price_pence))}<span className="text-lg font-semibold text-muted"> a month</span></p>
          <dl className="mt-5 divide-y divide-line border-t border-line">
            <div className="flex justify-between py-3"><dt className="text-muted">Bins</dt><dd className="font-semibold">{sub.bin_count}</dd></div>
            <div className="flex justify-between gap-4 py-3"><dt className="text-muted">Address</dt><dd className="text-right font-semibold">{[prop.address_line1, prop.postcode].join(", ")}</dd></div>
            <div className="flex justify-between py-3"><dt className="text-muted">Next payment</dt><dd className="font-semibold">{next ? formatShortDate(next) : "—"}</dd></div>
            <div className="flex justify-between py-3"><dt className="text-muted">Skips used this year</dt><dd className="font-semibold">{detail.skipsUsed} of {s.max_skips_per_year}</dd></div>
          </dl>
          {sub.status !== "cancelled" && Object.keys(priceList).length ? <div className="mt-5"><ChangeBins subscriptionId={sub.id} current={sub.bin_count} prices={priceList} /></div> : null}
        </Card>
        <Card>
          <SectionTitle>Coming up</SectionTitle>
          {detail.upcoming.length ? (
            <ul className="divide-y divide-line">
              {detail.upcoming.map((j, i) => {
                const verdict = skippable(j);
                return (
                  <li key={j.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div><p className="font-semibold">{formatDay(j.service_date)}</p><p className="text-sm text-muted">{j.bin_count} {j.bin_count === 1 ? "bin" : "bins"}{j.operator_id && home.cleaners.get(j.operator_id) ? ` · with ${home.cleaners.get(j.operator_id)}` : ""}</p></div>
                    {i === skipAt && j.job_type === "subscription_clean" ? <SkipButton jobId={j.id} dateLabel={formatDay(j.service_date)} disabledReason={verdict.allowed ? undefined : verdict.message} /> : null}
                  </li>
                );
              })}
            </ul>
          ) : <p className="text-muted">Your next clean will be booked once your Direct Debit is confirmed.</p>}
          <p className="mt-3 text-sm text-muted">Skip up to {s.skip_cutoff_hours} hours before. Skipped cleans aren&apos;t charged separately; your monthly price already averages 13 cleans over 12 payments.</p>
        </Card>
      </div>
      <Card>
        <SectionTitle>Access instructions</SectionTitle>
        <p className="mb-4 text-muted">Your cleaner sees these on the day. Gate codes are only shown to the cleaner assigned to your visit.</p>
        <AccessForm propertyId={prop.id} instructions={detail.access?.instructions ?? null} gateCode={detail.access?.gate_code ?? null} hazards={detail.access?.hazards ?? null} />
      </Card>
      {sub.status !== "cancelled" ? (
        <section id="cancel" className="rounded-[16px] border border-line p-6">
          <h2 className="text-xl font-extrabold text-racing">Cancel your plan</h2>
          <p className="mt-2 max-w-2xl text-muted">No fees, no notice period. We&apos;ll cancel the Direct Debit, and any cleans already booked after today will be cancelled too.</p>
          <div className="mt-4"><CancelPlan subscriptionId={sub.id} /></div>
        </section>
      ) : null}
    </div>
  );
}
