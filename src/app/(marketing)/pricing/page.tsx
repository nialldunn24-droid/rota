import { Faq, buildBinFaq } from "@/components/marketing/faq";
import { PricingCards } from "@/components/marketing/sections";
import { getPublicPolicies, getStandardPricing } from "@/lib/services/public-content";

export const metadata = { title: "Bin cleaning prices" };
export const revalidate = 300;

export default async function PricingPage() {
  const [price, p] = await Promise.all([getStandardPricing(), getPublicPolicies()]);
  return (
    <>
      <section className="wrap pt-8 md:pt-14">
        <span className="kicker !text-moss">Wheelie bin rounds</span>
        <h1 className="mt-3 max-w-3xl text-[44px] font-extrabold leading-none text-racing md:text-[68px]">One simple monthly price.</h1>
        <p className="mt-5 max-w-2xl text-lg">Paid by Direct Debit. No contract, no sign-up fee, no extras unless you approve them. Prices include VAT where it applies.</p>
      </section>
      <PricingCards price={price} intervalWeeks={p.intervalWeeks} cta />
      <section className="wrap pb-20"><h2 className="mb-4 text-3xl font-extrabold text-racing">Pricing questions</h2>
        <Faq items={buildBinFaq(p, price).filter((f) => /cost|skip|cancel|Direct Debit/i.test(f.q))} className="max-w-3xl" />
      </section>
    </>
  );
}
