import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Card, EmptyState, Notice } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { StatusChip } from "@/components/ui/chip";
import { CleanCard, SectionTitle, nextBillingDate } from "@/components/portal/bits";
import { ChangeBins, SkipButton } from "@/components/portal/controls";
import { requireUser } from "@/lib/auth/session";
import { canSkip } from "@/lib/domain/schedule";
import { formatDay, formatShortDate, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { firstName } from "@/lib/domain/templates";
import { getCustomerHome, getSubscriptionDetail, signPhotos } from "@/lib/services/portal";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Your account" };

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Europe/London" }).format(new Date()));
  return h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening";
}

export default async function AccountOverview({ searchParams }: { searchParams: Promise<{ sub?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser("/account");
  const home = await getCustomerHome(user.id);
  const name = firstName(home.profile.full_name);
  const sub = home.subscriptions.find((s) => s.id === sp.sub) ?? home.subscriptions[0];

  if (!sub) {
    return (
      <div className="max-w-3xl">
        <h1 className="mb-6 text-[36px] font-extrabold text-racing">{greeting()}, {name}.</h1>
        <EmptyState title="No active plan" action={<Link href="/book" className={buttonVariants()}>Check availability</Link>}>You don&apos;t have a bin cleaning plan at the moment. It takes two minutes to set one up.</EmptyState>
      </div>
    );
  }

  const prop = sub.properties as unknown as { id: string; address_line1: string; postcode: string; service_area_id: string };
  const db = await createClient();
  const [detail, priceRows, oneOffs] = await Promise.all([
    getSubscriptionDetail(sub.id),
    db.from("service_areas").select("sector").eq("id", prop.service_area_id).single()
      .then(async ({ data }) => (await db.rpc("price_table", { p_sector: data?.sector ?? "" })).data as unknown as { bins: number; monthly_price_pence: number }[]),
    db.from("service_products").select("id,name,description,season").eq("kind", "one_off").eq("active", true).limit(1),
  ]);
  const prices = Object.fromEntries((priceRows ?? []).map((r) => [Number(r.bins), Number(r.monthly_price_pence)]));
  const next = detail.upcoming[0];
  const today = ukToday();
  const skip = next ? canSkip({ jobStatus: next.status, jobType: next.job_type, serviceDate: next.service_date, now: new Date(), cutoffHours: home.settings.skip_cutoff_hours, maxSkipsPerYear: home.settings.max_skips_per_year, skipsUsedLast12Months: detail.skipsUsed }) : null;
  const photos = await signPhotos(detail.recent.flatMap((j) => (j.job_proof_photos ?? []).slice(0, 1).map((p) => p.storage_path)));
  const offer = oneOffs.data?.[0];
  const quote = offer ? (await db.rpc("one_off_quote", { p_property: prop.id, p_product: offer.id })).data as unknown as { price_pence: number; scheduled_date: string; slots_left: number }[] | null : null;
  const nextPay = nextBillingDate(sub.billing_day_of_month, today);
  const cleaner = next?.operator_id ? home.cleaners.get(next.operator_id) : undefined;
  const pastDue = sub.status === "past_due";

  return (
    <div className="flex max-w-[1040px] flex-col gap-8">
      <div>
        <p className="kicker">{prop.address_line1}, {prop.postcode}</p>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-[36px] font-extrabold leading-tight text-racing">{greeting()}, {name}.</h1>
          {sub.status === "active" ? <span className="inline-flex items-center gap-1.5 rounded-full bg-mist px-3 py-1 text-[13px] font-semibold text-racing"><span className="size-2 rounded-full bg-success" aria-hidden />Subscription active</span> : <StatusChip status={sub.status} />}
        </div>
        {home.subscriptions.length > 1 ? (
          <nav aria-label="Your homes" className="mt-3 flex flex-wrap gap-2">
            {home.subscriptions.map((s) => { const p = s.properties as unknown as { address_line1: string }; return (
              <Link key={s.id} href={`/account?sub=${s.id}`} aria-current={s.id === sub.id ? "true" : undefined} className={`rounded-full px-4 py-2 text-sm font-semibold ${s.id === sub.id ? "bg-racing text-white" : "bg-white text-racing"}`}>{p.address_line1}</Link>
            ); })}
          </nav>
        ) : null}
      </div>

      {pastDue ? <Notice tone="error" title="We couldn't collect your last payment.">Your cleans are on hold until it&apos;s sorted. Check your bank has the Direct Debit, or <Link href="/contact" className="underline">contact us</Link>.</Notice> : null}
      {sub.status === "pending_mandate" ? <Notice tone="info" title="Waiting for your Direct Debit">We&apos;ll confirm your first clean as soon as GoCardless confirms your Direct Debit.</Notice> : null}

      <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <section className="rounded-[22px] bg-racing p-6 text-chalk md:p-7" aria-labelledby="next-clean">
          <p id="next-clean" className="kicker !text-mist">Next clean</p>
          {next ? (
            <>
              <p className="mt-2 font-display text-[44px] font-extrabold leading-none text-zest">{formatDay(next.service_date)}</p>
              <p className="mt-3 max-w-md text-mist">{next.bin_count === 2 ? "Both bins" : next.bin_count === 1 ? "Your bin" : `All ${next.bin_count} bins`}{cleaner ? `, with ${cleaner}` : ""}. Please leave them out by 8am. We&apos;ll text you the evening before.</p>
              <div className="mt-6 flex flex-wrap gap-3">
                <SkipButton jobId={next.id} dateLabel={formatDay(next.service_date)} dark disabledReason={skip && !skip.allowed ? skip.message : undefined} />
                <ChangeBins subscriptionId={sub.id} current={sub.bin_count} prices={prices} label="Add another bin" variant="soft" />
              </div>
              {skip && !skip.allowed ? <p className="mt-3 text-sm text-mist">{skip.message}</p> : null}
            </>
          ) : <p className="mt-2 text-mist">{pastDue ? "No cleans are booked while your payment is outstanding." : "Your next clean will appear here once it's scheduled."}</p>}
        </section>

        <Card className="flex flex-col gap-3">
          <p className="kicker">Your plan</p>
          <p className="font-display text-[44px] font-extrabold leading-none text-racing">{formatPence(Number(sub.monthly_price_pence), { compact: true })}<span className="font-sans text-base font-medium text-muted"> /month</span></p>
          <dl className="space-y-1.5 text-[15px]">
            <div><dt className="sr-only">Plan</dt><dd>{sub.bin_count === 1 ? "One bin" : `${sub.bin_count} bins`} · every {Math.round(sub.service_interval_days / 7)} weeks</dd></div>
            <div className="flex gap-1"><dt>Next payment</dt><dd className="font-semibold">{nextPay ? `${formatDay(nextPay)} by Direct Debit` : "Being set up"}</dd></div>
            <div className="flex gap-1"><dt>Skips used:</dt><dd className="font-semibold">{detail.skipsUsed} of {home.settings.max_skips_per_year} this year</dd></div>
          </dl>
          <Link href="/account/payments" className="mt-auto inline-flex min-h-11 items-center gap-1 font-semibold text-moss">Payments and invoices <ArrowRight className="size-4" aria-hidden /></Link>
        </Card>
      </div>

      {offer && quote?.[0] ? (
        <section className="grid items-center gap-4 rounded-[22px] bg-zest p-6 md:grid-cols-[1fr_auto] md:p-7">
          <div>
            <p className="kicker !text-racing">{offer.season ? `${offer.season[0]!.toUpperCase()}${offer.season.slice(1)} · ` : ""}for your street</p>
            <h2 className="mt-1 text-[28px] font-extrabold leading-tight text-racing">{offer.name}</h2>
            <p className="mt-1">{formatPence(Number(quote[0].price_pence), { compact: true })} one-off. Next visit: {formatDay(quote[0].scheduled_date)}.{quote[0].slots_left > 0 && quote[0].slots_left <= 10 ? ` ${quote[0].slots_left} slots left.` : ""}</p>
          </div>
          <Link href={`/account/services?product=${offer.id}`} className={buttonVariants()}>See the offer</Link>
        </section>
      ) : null}

      <section>
        <SectionTitle action={<Link href="/account/history" className="font-semibold text-moss underline">See all</Link>}>Previous cleans</SectionTitle>
        {detail.recent.length ? (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
            {detail.recent.slice(0, 3).map((c) => <CleanCard key={c.id} c={{ ...c, photo: photos.get(c.job_proof_photos?.[0]?.storage_path ?? "") ?? null }} cleaner={c.operator_id ? home.cleaners.get(c.operator_id) : undefined} />)}
          </div>
        ) : <EmptyState title="No cleans yet">Your first clean is {sub.anchor_date ? formatDay(sub.anchor_date) : "coming up"}. You&apos;ll see a photo here when it&apos;s done.</EmptyState>}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <SectionTitle action={<Link href="/account/payments" className="font-semibold text-moss underline">Download invoices</Link>}>Payments</SectionTitle>
          {detail.payments.length ? (
            <table className="w-full text-left text-[15px]">
              <thead className="text-muted"><tr><th className="py-2 font-medium">Date</th><th className="font-medium">Amount</th><th className="font-medium">Status</th></tr></thead>
              <tbody>{detail.payments.map((p) => (
                <tr key={p.id} className="border-t border-line"><td className="py-3">{formatShortDate(p.charge_date ?? p.created_at.slice(0, 10))}</td><td>{formatPence(Number(p.amount_pence))}</td><td><StatusChip status={p.status} /></td></tr>
              ))}</tbody>
            </table>
          ) : <p className="text-muted">No payments yet. Your first payment is {nextPay ? formatDay(nextPay) : "being set up"}.</p>}
        </Card>
        <Card className="flex flex-col gap-3">
          <SectionTitle>Property instructions</SectionTitle>
          <p className="text-[15px]">{detail.access?.instructions || "No instructions yet. Tell your cleaner where your bins are."}{detail.access?.gate_code ? " Gate code saved." : ""}</p>
          <Link href="/account/subscription" className="inline-flex min-h-11 items-center gap-1 font-semibold text-moss">Edit instructions <ArrowRight className="size-4" aria-hidden /></Link>
          <hr className="border-line" />
          <SectionTitle>Your details</SectionTitle>
          <p className="text-[15px]"><b>{home.profile.full_name}</b><br />{home.profile.email}{home.profile.phone ? ` · ${home.profile.phone}` : ""}</p>
          <div className="flex flex-wrap gap-4"><Link href="/account/settings" className="inline-flex min-h-11 items-center gap-1 font-semibold text-moss">Update details <ArrowRight className="size-4" aria-hidden /></Link>
            <Link href="/account/subscription#cancel" className="inline-flex min-h-11 items-center font-semibold text-error">Cancel subscription</Link></div>
        </Card>
      </div>
    </div>
  );
}
