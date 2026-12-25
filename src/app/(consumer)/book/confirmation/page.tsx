import { Check, Clock } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { LogoMark } from "@/components/shared/brand";
import { formatDay } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { firstName } from "@/lib/domain/templates";
import { getSessionUser } from "@/lib/auth/session";
import { readFunnel } from "@/lib/services/funnel-state";
import { createAdminClient } from "@/lib/supabase/admin";
import { uuidSchema } from "@/lib/validation/schemas";
import { ClearFunnel, AutoRefresh } from "./client";

export const metadata = { title: "Booking confirmation" };
export const dynamic = "force-dynamic";

/**
 * Shows the real subscription state. Reaching this page never activates
 * anything: activation happens only when GoCardless's signed webhook confirms
 * the mandate. Only the browser that booked (funnel cookie) or the signed-in
 * owner can view it.
 */
export default async function ConfirmationPage({ searchParams }: { searchParams: Promise<{ subscription?: string }> }) {
  const sp = await searchParams;
  const id = uuidSchema.safeParse(sp.subscription);
  if (!id.success) redirect("/book");
  const [funnel, user] = await Promise.all([readFunnel(), getSessionUser()]);
  const db = createAdminClient();
  const { data: sub } = await db.from("subscriptions")
    .select("id,status,bin_count,monthly_price_pence,anchor_date,proposed_first_date,customer_id,properties(address_line1,postcode),profiles:customer_id(full_name,email)")
    .eq("id", id.data).maybeSingle();
  if (!sub || (funnel?.subscriptionId !== sub.id && user?.id !== sub.customer_id)) redirect("/book");
  const prof = sub.profiles as unknown as { full_name: string; email: string } | null;
  const prop = sub.properties as unknown as { address_line1: string; postcode: string } | null;
  const active = sub.status === "active";
  const firstClean = sub.anchor_date ?? sub.proposed_first_date;

  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-[560px] flex-col gap-6 px-5 py-10">
      <div className="flex justify-between"><LogoMark size={32} /><Link href="/" className="font-semibold underline">Home</Link></div>
      {active ? (
        <>
          <ClearFunnel />
          <div className="grid size-16 place-items-center rounded-full bg-zest" aria-hidden><Check className="size-9 text-racing" strokeWidth={3} /></div>
          <h1 className="text-[40px] font-extrabold leading-none text-racing">You&apos;re all set, {firstName(prof?.full_name)}.</h1>
        </>
      ) : sub.status === "pending_mandate" ? (
        <>
          <AutoRefresh seconds={5} />
          <div className="grid size-16 place-items-center rounded-full bg-mist" aria-hidden><Clock className="size-8 text-racing" /></div>
          <h1 className="text-[36px] font-extrabold leading-none text-racing">Confirming your Direct Debit…</h1>
          <Notice tone="info">This usually takes a few seconds. This page updates by itself, and we&apos;ll email you once it&apos;s confirmed. If you didn&apos;t finish on GoCardless&apos;s page, <Link href="/book/checkout?step=debit" className="font-semibold underline">go back and complete it</Link>.</Notice>
        </>
      ) : (
        <>
          <h1 className="text-[36px] font-extrabold leading-none text-racing">We couldn&apos;t complete your booking.</h1>
          <Notice tone="error">Your Direct Debit wasn&apos;t set up, so nothing will be charged. <Link href="/contact" className="font-semibold underline">Contact us</Link> and we&apos;ll help.</Notice>
        </>
      )}
      <dl className="divide-y divide-line rounded-[16px] border border-line bg-white px-5">
        <div className="flex justify-between gap-4 py-4"><dt className="text-muted">Plan</dt><dd className="font-semibold">{sub.bin_count === 1 ? "One bin" : `${sub.bin_count} bins`}, {formatPence(Number(sub.monthly_price_pence), { compact: true })}/mo</dd></div>
        {prop ? <div className="flex justify-between gap-4 py-4"><dt className="text-muted">Address</dt><dd className="text-right font-semibold">{prop.address_line1}, {prop.postcode}</dd></div> : null}
        {firstClean ? <div className="flex justify-between gap-4 py-4"><dt className="text-muted">First clean</dt><dd className="font-semibold">{formatDay(firstClean)}</dd></div> : null}
      </dl>
      {active ? (
        <>
          <section>
            <h2 className="text-2xl font-extrabold text-racing">What happens next</h2>
            <ol className="mt-3 space-y-2 text-[17px]">
              <li>1. We text you the evening before.</li><li>2. Leave your bins accessible by 8am.</li><li>3. You get a photo when it&apos;s done.</li>
            </ol>
          </section>
          <Link href={user ? "/account" : `/login?email=${encodeURIComponent(prof?.email ?? "")}&next=/account`} className={buttonVariants({ size: "lg", className: "w-full" })}>Go to my account</Link>
          {prof?.email ? <p className="text-center text-sm text-muted">Confirmation sent to {prof.email}</p> : null}
        </>
      ) : null}
    </main>
  );
}
