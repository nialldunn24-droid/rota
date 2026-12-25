import Link from "next/link";
import { Steps } from "@/components/marketing/sections";
import { buttonVariants } from "@/components/ui/button";
import { getPublicPolicies } from "@/lib/services/public-content";

export const metadata = { title: "How it works" };
export const revalidate = 300;

export default async function HowItWorksPage() {
  const p = await getPublicPolicies();
  const detail = [
    ["Before your clean", "We text you the evening before. Leave your bins somewhere we can reach them by 8am, usually right after your council collection."],
    ["On the day", "Your local cleaner washes each bin inside and out, sanitises it, and leaves it where they found it."],
    ["Proof every time", "Your cleaner takes a photo or scans the sticker on each bin. It appears in your account straight away."],
    ["If we can't get to them", "If a gate is locked or the bins aren't out, we tell you why so it's easy to fix next time."],
    ["You stay in control", `Skip up to ${p.max_skips_per_year} cleans in any 12 months (up to ${p.skip_cutoff_hours} hours before), add a bin, or cancel any time in your account.`],
    ["Paying", "One monthly Direct Debit through GoCardless, protected by the Direct Debit Guarantee. Nothing else is charged unless you approve it."],
  ];
  return (
    <>
      <section className="wrap pb-6 pt-8 md:pt-14">
        <span className="kicker !text-moss">How it works</span>
        <h1 className="mt-3 max-w-3xl text-[44px] font-extrabold leading-none text-racing md:text-[68px]">Clean bins every {p.intervalWeeks} weeks, without thinking about it.</h1>
      </section>
      <Steps intervalWeeks={p.intervalWeeks} />
      <section className="wrap grid gap-6 py-16 md:grid-cols-2 md:py-20">
        {detail.map(([t, d]) => (
          <div key={t} className="rounded-[20px] border border-line bg-white p-7">
            <h2 className="text-2xl font-bold text-racing">{t}</h2>
            <p className="mt-2 leading-relaxed">{d}</p>
          </div>
        ))}
        <div className="md:col-span-2"><Link href="/book" className={buttonVariants({ size: "lg" })}>Check availability</Link></div>
      </section>
    </>
  );
}
