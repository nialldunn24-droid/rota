import { Check } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FunnelShell, FunnelTitle } from "@/components/consumer/funnel-shell";
import { buttonVariants } from "@/components/ui/button";
import { addDays, formatDay } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { billingDayFor } from "@/lib/payments/gocardless/process";
import { priceTable } from "@/lib/services/booking";
import { readFunnel } from "@/lib/services/funnel-state";
import { getPublicPolicies } from "@/lib/services/public-content";

export const metadata = { title: "Your plan" };
export const dynamic = "force-dynamic";
const WORDS = ["", "One bin", "Two bins", "Three bins", "Four bins", "Five bins", "Six bins", "Seven bins", "Eight bins", "Nine bins", "Ten bins"];

/** First collection date: the first billing-day on or after the first clean (matches the GoCardless schedule). */
function firstPaymentDate(firstClean: string): string {
  const day = billingDayFor(firstClean);
  let d = firstClean;
  for (let i = 0; i < 40 && Number(d.slice(8, 10)) !== day; i++) d = addDays(d, 1);
  return d;
}

export default async function PlanPage() {
  const s = await readFunnel();
  if (!s) redirect("/book");
  if (!s.bins) redirect("/book/bins");
  const [prices, p] = await Promise.all([priceTable(s.sector), getPublicPolicies()]);
  const monthly = prices.get(s.bins);
  if (monthly === undefined) redirect("/book/bins?error=1");
  const perBin = Math.round(monthly / s.bins);
  return (
    <FunnelShell step={4} back="/book/bins">
      <FunnelTitle>Your plan</FunnelTitle>
      <section className="rounded-[22px] bg-racing p-6 text-chalk" aria-label="Plan summary">
        <p className="text-[17px]">{WORDS[s.bins]}, cleaned every {p.intervalWeeks} weeks</p>
        <p className="mt-1 font-display text-[64px] font-extrabold leading-none text-zest">{formatPence(monthly, { compact: true })}<span className="font-sans text-lg font-medium text-mist"> /month</span></p>
        <p className="mt-1 text-mist">{s.bins > 1 ? `${formatPence(perBin, { compact: true })} a bin. ` : ""}Paid by Direct Debit.</p>
        <ul className="mt-5 space-y-2.5 border-t border-white/15 pt-5">
          {["Inside and out clean", "Photo after every clean", "Skip or cancel anytime", "Re-clean free within 48 hours"].map((t) => (
            <li key={t} className="flex items-center gap-2.5"><Check className="size-5 text-zest" aria-hidden />{t}</li>
          ))}
        </ul>
      </section>
      <div className="rounded-[16px] border border-line bg-white p-5 text-[15px] leading-relaxed">
        <p className="font-semibold">No extras to pay.</p>
        <p>Nothing else is charged unless you approve it.
          {s.firstDate ? <> First clean <b>{formatDay(s.firstDate)}</b>, first payment <b>{formatDay(firstPaymentDate(s.firstDate))}</b>.</> : null}</p>
      </div>
      <Link href="/book/checkout" className={buttonVariants({ size: "lg", className: "w-full" })}>Looks good</Link>
    </FunnelShell>
  );
}
