import { CoverageChips } from "@/components/marketing/sections";
import { PostcodeForm } from "@/components/marketing/postcode-form";
import { getCoverage } from "@/lib/services/public-content";

export const metadata = { title: "Where we clean" };
export const revalidate = 300;

export default async function AreasPage() {
  const coverage = await getCoverage();
  return (
    <section className="wrap pb-20 pt-8 md:pt-14">
      <span className="kicker !text-moss">Coverage</span>
      <h1 className="mt-3 max-w-3xl text-[44px] font-extrabold leading-none text-racing md:text-[68px]">Where we are.</h1>
      <p className="mt-5 max-w-2xl text-lg">We grow street by street, so every route is tight and every cleaner is local. We only open an area when a vetted cleaner has space, so every booking is honoured.</p>
      <div className="mt-8"><CoverageChips areas={coverage} /></div>
      <div className="mt-12 rounded-[22px] bg-white p-7 md:p-10">
        <h2 className="text-3xl font-extrabold text-racing">Check your street</h2>
        <p className="mb-5 mt-2 text-muted">Not covered yet? Join the waitlist. Every sign-up helps us bring a cleaner to your area sooner.</p>
        <PostcodeForm id="areas-postcode" />
      </div>
    </section>
  );
}
