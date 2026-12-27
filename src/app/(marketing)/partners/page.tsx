import type { Metadata } from "next";
import Link from "next/link";
import { InterestForm } from "@/components/marketing/interest-form";
import { buttonVariants } from "@/components/ui/button";
import { formatPence, splitCommission } from "@/lib/domain/money";
import { getCatalogue } from "@/lib/services/catalogue";
import { createAdminClient } from "@/lib/supabase/admin";
import { must } from "@/lib/supabase/must";

export const metadata: Metadata = { title: "Become a ROTA partner", description: "Get local jobs for your business. Choose your services, area and days. ROTA handles booking and payment." };
export const revalidate = 300;

export default async function PartnersPage() {
  const [catalogue, settings] = await Promise.all([getCatalogue(), must(createAdminClient().from("platform_settings").select("commission_bps").single())]);
  const bps = settings.commission_bps, job = 8000, split = splitCommission(job, bps);
  const steps = [["Apply", "Tell us about your business, the services you offer and where you work. It takes about ten minutes, and you can stop and come back."], ["We check your documents", "What we need depends on the work. Everyone shows identity and right to work. Most trades also need insurance."],
    ["Get requests", "See the job, the area and exactly what you'll earn, then accept or decline."], ["Do the work, get paid", "Mark it complete on your phone. Your earnings are added to your next weekly payout through Stripe."]];
  return (
    <>
      <section className="wrap grid items-center gap-10 pb-16 pt-8 md:pt-14 lg:grid-cols-[1.3fr_1fr]">
        <div>
          <h1 className="text-[48px] font-extrabold leading-[0.98] text-racing md:text-[80px]">Local work, on your terms.</h1>
          <p className="mt-5 max-w-xl text-lg md:text-xl">You run your business. ROTA brings you customers nearby, takes the payment and sends the reminders. You choose the services, the streets and the days.</p>
          <div className="mt-7 flex flex-wrap gap-3"><Link href="/partners/apply" className={buttonVariants({ size: "lg", variant: "zest" })}>Become a ROTA partner</Link><Link href="/login?next=/operator" className={buttonVariants({ size: "lg", variant: "secondary" })}>Partner log in</Link></div>
        </div>
        <div className="rounded-[28px] bg-racing p-7 text-chalk md:p-9">
          <p className="text-mist">Example job</p>
          <dl className="mt-3 text-lg"><div className="flex justify-between border-b border-moss py-3"><dt>Customer pays</dt><dd>{formatPence(job)}</dd></div><div className="flex justify-between border-b border-moss py-3"><dt>ROTA commission, {bps / 100}%</dt><dd>−{formatPence(split.platform)}</dd></div></dl>
          <p className="mt-4 text-mist">You earn</p><p className="font-display text-[64px] font-extrabold leading-none text-zest">{formatPence(split.operator)}</p>
          <p className="mt-3 text-[15px] text-mist">No joining fee and no charge for leads. The rate can differ by service, and is always shown before you accept.</p>
        </div>
      </section>
      <section className="bg-white py-16 md:py-20"><div className="wrap"><h2 className="text-[34px] font-extrabold text-racing md:text-5xl">How it works</h2>
        <ol className="mt-8 grid gap-8 md:grid-cols-4">{steps.map(([t, d], i) => <li key={t}><span aria-hidden className="font-display text-[44px] font-extrabold leading-none text-moss">{i + 1}</span><h3 className="mt-2 text-xl font-bold text-racing">{t}</h3><p className="mt-1.5 leading-relaxed">{d}</p></li>)}</ol></div></section>
      <section className="wrap grid gap-12 py-16 md:py-20 lg:grid-cols-[1.3fr_1fr]">
        <div><h2 className="text-[34px] font-extrabold text-racing md:text-5xl">Work we&apos;re looking for</h2>
          <dl className="mt-6 divide-y divide-line border-y border-line">{catalogue.map((c) => <div key={c.id} className="grid gap-1 py-4 md:grid-cols-[200px_1fr]"><dt className="font-display text-xl font-bold text-racing">{c.name}</dt><dd>{c.services.map((s) => s.name).join(", ")}</dd></div>)}</dl>
          <p className="mt-5 text-[15px] text-muted">You stay an independent business. You&apos;re responsible for your work, tax, insurance and any staff.</p></div>
        <div className="self-start rounded-[22px] border border-line bg-white p-6 md:p-8"><h2 className="text-2xl font-extrabold text-racing">Not ready to apply?</h2><p className="mb-5 mt-1 text-muted">Leave your details and we&apos;ll be in touch when there&apos;s demand near you.</p><InterestForm /></div>
      </section>
    </>
  );
}
