import Link from "next/link";
import { HowItWorks } from "@/components/marketing/home";
import { buttonVariants } from "@/components/ui/button";
import { getPublicPolicies } from "@/lib/services/public-content";

export const metadata = { title: "How it works" };
export const revalidate = 300;

export default async function HowItWorksPage() {
  const p = await getPublicPolicies();
  const detail = [
    ["Who does what", "ROTA runs the marketplace: search, booking, payment and support. The partner is an independent business that carries out the work and is responsible for it."],
    ["Choosing a partner", "Some services have one ROTA price and go to suitable partners near you. For others, partners set their own prices and you choose who to ask."],
    ["When a partner accepts", "We tell you who it is and ask you to confirm payment. They only get your exact address in the days around a confirmed visit."],
    ["Paying", "One-off jobs: by card once a partner accepts, or by Direct Debit after the job if you already have one with us. Regular services: by Direct Debit after each completed visit. A booking is only confirmed when the payment provider tells us it went through."],
    ["Changing your mind", `Move or skip a visit up to ${p.skip_cutoff_hours} hours before unless the service says otherwise. Cancel a paid one-off up to ${p.one_off_cancel_cutoff_hours} hours before for a full refund. Regular services have no minimum term.`],
    ["If something goes wrong", "A no-show, damage or a job that isn't right: report it from the booking. We contact the partner, hold their pay for that visit and tell you the outcome, which can include a refund."],
  ];
  return (
    <>
      <section className="wrap pb-12 pt-8 md:pt-14"><h1 className="max-w-3xl text-[44px] font-extrabold leading-none text-racing md:text-[68px]">How ROTA works</h1></section>
      <HowItWorks />
      <section className="wrap py-16 md:py-20">
        <dl className="grid gap-x-12 gap-y-8 md:grid-cols-2">{detail.map(([t, d]) => <div key={t}><dt className="font-display text-2xl font-bold text-racing">{t}</dt><dd className="mt-2 leading-relaxed">{d}</dd></div>)}</dl>
        <Link href="/services" className={buttonVariants({ size: "lg", className: "mt-10" })}>Find services</Link>
      </section>
    </>
  );
}
