import { Faq, buildFaq } from "@/components/marketing/faq";
import { BrowseAll, HomeHero, HowItWorks, LocalPartners, PartnerCta, PopularServices, RegularAndOneOff, WhyRota } from "@/components/marketing/home";
import { Reviews } from "@/components/marketing/reviews";
import { getCatalogue, getRegions, getReviews } from "@/lib/services/catalogue";

export const revalidate = 300;

export default async function HomePage() {
  const [catalogue, regions, reviews] = await Promise.all([getCatalogue(), getRegions(), getReviews(undefined, 3)]);
  const live = regions.filter((r) => r.status === "live").map((r) => r.name);
  return (
    <>
      <HomeHero regions={live} />
      <PopularServices services={catalogue.flatMap((c) => c.services).filter((s) => s.featured)} />
      <BrowseAll categories={catalogue} />
      <HowItWorks />
      <WhyRota />
      <RegularAndOneOff />
      <LocalPartners regions={live} />
      {reviews.length ? <Reviews reviews={reviews} className="wrap pt-16 md:pt-20" /> : null}
      <PartnerCta />
      <section className="wrap pb-20"><h2 className="text-[34px] font-extrabold text-racing md:text-[44px]">Good questions</h2><Faq items={buildFaq().slice(0, 6)} className="mt-6 max-w-3xl" /></section>
    </>
  );
}
