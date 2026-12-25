import { Faq, buildFaq } from "@/components/marketing/faq";
import { Benefits, CoverageChips, Hero, PricingCards, SeasonalCta, Steps } from "@/components/marketing/sections";
import { getCoverage, getOneOffServices, getPublicPolicies, getStandardPricing } from "@/lib/services/public-content";

export const revalidate = 300;

export default async function HomePage() {
  const [price, coverage, policies, oneOffs] = await Promise.all([getStandardPricing(), getCoverage(), getPublicPolicies(), getOneOffServices()]);
  const active = coverage.filter((c) => c.status === "active");
  const oneOffFrom = oneOffs.map((o) => o.fromPence).filter((n): n is number => n !== null);
  return (
    <>
      <Hero activeDistricts={active.map((a) => `${a.name} ${a.district}`).slice(0, 2)} fromPence={price.one} />
      <Steps intervalWeeks={policies.intervalWeeks} />
      <PricingCards price={price} intervalWeeks={policies.intervalWeeks} />
      <Benefits />
      <section className="bg-white py-16 md:py-20">
        <div className="wrap grid gap-12 lg:grid-cols-2">
          <div>
            <h2 className="text-[34px] font-extrabold text-racing md:text-[44px]">Where we are</h2>
            <p className="mb-5 mt-3.5 text-[17px] leading-normal">We grow street by street, so every route is tight and every cleaner is local.</p>
            <CoverageChips areas={coverage} />
          </div>
          <div>
            <h2 className="mb-4 text-[34px] font-extrabold text-racing md:text-[44px]">Questions</h2>
            <Faq items={buildFaq(policies, price).slice(0, 4)} />
          </div>
        </div>
      </section>
      <SeasonalCta fromPence={oneOffFrom.length ? Math.min(...oneOffFrom) : null} />
    </>
  );
}
