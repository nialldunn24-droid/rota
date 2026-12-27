import { Faq, buildBinFaq, buildFaq } from "@/components/marketing/faq";
import { getPublicPolicies, getStandardPricing } from "@/lib/services/public-content";

export const metadata = { title: "Questions" };
export const revalidate = 300;

export default async function FaqPage() {
  const [p, price] = await Promise.all([getPublicPolicies(), getStandardPricing()]);
  const items = buildFaq(), bins = buildBinFaq(p, price);
  const jsonLd = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: [...items, ...bins].map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) };
  return (
    <section className="wrap max-w-3xl pb-20 pt-8 md:pt-14">
      <h1 className="text-[44px] font-extrabold leading-none text-racing md:text-[68px]">Questions</h1>
      <Faq items={items} className="mt-10" />
      <h2 className="mt-14 text-[30px] font-extrabold text-racing">Wheelie bin rounds</h2>
      <Faq items={bins} className="mt-5" />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
    </section>
  );
}
