import Link from "next/link";
import { Bin } from "@/components/shared/brand";
import { buttonVariants } from "@/components/ui/button";
import { formatPence } from "@/lib/domain/money";
import type { CoverageDistrict } from "@/lib/services/public-content";
import { cn } from "@/lib/utils";
import { PostcodeForm } from "./postcode-form";

export function Hero({ activeDistricts, fromPence }: { activeDistricts: string[]; fromPence: number }) {
  return (
    <section className="wrap grid items-center gap-10 pb-16 pt-6 md:pt-10 lg:grid-cols-[1.1fr_1fr] lg:gap-12 lg:pb-[72px]">
      <div className="flex flex-col gap-6">
        {activeDistricts.length ? <span className="kicker !text-moss">Now cleaning bins across {activeDistricts.join(", ")}</span> : null}
        <h1 className="text-[52px] font-extrabold leading-[0.98] text-racing sm:text-[68px] lg:text-[84px]">One less job to worry about.</h1>
        <p className="max-w-[520px] text-lg leading-normal md:text-xl">Keep your bins fresh and clean with reliable, scheduled cleaning right outside your home.</p>
        <PostcodeForm />
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[15px] text-muted">
          <li>✓ From {formatPence(fromPence, { compact: true })} a month</li><li>✓ Cancel anytime</li><li>✓ Vetted local cleaners</li>
        </ul>
      </div>
      <div className="relative h-[360px] overflow-hidden rounded-[32px] bg-racing md:h-[520px]" aria-hidden>
        <div className="absolute -right-[60px] -top-[60px] size-[260px] rounded-full border-[44px] border-zest opacity-95" />
        <div className="absolute bottom-0 left-6 flex items-end gap-4 md:left-11 md:gap-[22px] [&_svg]:h-auto [&_svg]:max-w-[28vw] md:[&_svg]:max-w-none">
          <Bin colour="green" height={270} tick /><Bin colour="black" height={240} /><Bin colour="blue" height={260} />
        </div>
        <div className="absolute left-6 top-6 rounded-[16px] bg-chalk px-[18px] py-3.5 text-[15px] leading-snug md:left-8 md:top-8">
          <b>Cleaned today</b><br /><span className="text-muted">Photo added to your account</span>
        </div>
      </div>
    </section>
  );
}

export function Steps({ intervalWeeks }: { intervalWeeks: number }) {
  const steps = [
    ["Check your postcode", "We only open streets where a local cleaner has space, so every booking is honoured."],
    ["Pick your bins", "One, two or three. One simple monthly price by Direct Debit."],
    ["Forget about it", `We clean every ${intervalWeeks} weeks, outside your house. You get a photo when it's done.`],
  ];
  return (
    <section className="bg-white py-16 md:py-20">
      <div className="wrap">
        <h2 className="mb-10 text-[36px] font-extrabold leading-tight text-racing md:text-5xl">Three steps. Then we handle it.</h2>
        <ol className="grid gap-6 md:grid-cols-3">
          {steps.map(([t, d], i) => (
            <li key={t} className="rounded-[20px] bg-chalk p-7">
              <div className="font-display text-[56px] font-extrabold leading-none text-moss" aria-hidden>{i + 1}</div>
              <h3 className="my-2 text-2xl font-bold">{t}</h3>
              <p className="leading-normal">{d}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export function PricingCards({ price, intervalWeeks, cta = false }: { price: { one: number; two: number; three: number; extraBin: number | null }; intervalWeeks: number; cta?: boolean }) {
  const perBin = (p: number, n: number) => formatPence(Math.round(p / n), { compact: true });
  const plans = [
    { name: "One bin", p: price.one, note: "Perfect for a single general waste bin." },
    { name: "Two bins", p: price.two, note: `${perBin(price.two, 2)} a bin. General and recycling.`, popular: true },
    { name: "Three or more", p: price.three, note: `${perBin(price.three, 3)} a bin.${price.extraBin ? ` Add any extra for ${formatPence(price.extraBin, { compact: true })}.` : ""}` },
  ];
  return (
    <section className="wrap py-16 md:py-20">
      <div className="mb-9 flex flex-wrap items-end justify-between gap-4">
        <h2 className="text-[36px] font-extrabold leading-tight text-racing md:text-5xl">Simple monthly pricing</h2>
        <p className="max-w-[340px] text-muted">Every plan: cleaning every {intervalWeeks} weeks, inside and out, no contract.</p>
      </div>
      <div className="grid gap-6 md:grid-cols-3">
        {plans.map((pl) => (
          <div key={pl.name} className={cn("relative rounded-[20px] border bg-white p-7", pl.popular ? "border-2 border-racing" : "border-line")}>
            {pl.popular ? <span className="absolute -top-[15px] left-6 rounded-full bg-zest px-3.5 py-1.5 text-[13px] font-bold text-racing">Most popular</span> : null}
            <h3 className="text-2xl font-bold">{pl.name}</h3>
            <p className="my-2.5 font-display text-[60px] font-extrabold leading-[1.1] text-racing">
              {formatPence(pl.p, { compact: true })}<span className="font-sans text-[17px] font-medium text-muted"> /month</span>
            </p>
            <p className="text-[15px] text-muted">{pl.note}</p>
          </div>
        ))}
      </div>
      {cta ? <div className="mt-8"><Link href="/book" className={buttonVariants({ size: "lg" })}>Check availability</Link></div> : null}
    </section>
  );
}

export function Benefits() {
  const items = [
    ["Reliable", "Same cleaner, same rhythm. Council delay? We re-plan for you."],
    ["Proven", "A photo of every clean, in your account."],
    ["Local", "Insured, ID-checked cleaners who live near you."],
    ["Flexible", "Skip a clean, add a bin, or cancel in two taps."],
  ];
  return (
    <section className="bg-racing py-16 text-chalk md:py-20">
      <div className="wrap">
        <h2 className="mb-9 text-[36px] font-extrabold leading-tight md:text-5xl">Fresh bins, without the faff</h2>
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {items.map(([t, d]) => (
            <div key={t}><h3 className="text-[22px] font-bold text-zest">{t}</h3><p className="mt-2 leading-normal text-mist">{d}</p></div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function CoverageChips({ areas }: { areas: CoverageDistrict[] }) {
  return (
    <ul className="flex flex-wrap gap-2.5">
      {areas.map((a) => (
        <li key={a.district} className={cn("inline-flex min-h-10 items-center rounded-full px-4 font-semibold",
          a.status === "active" ? "bg-mist text-racing" : "border border-dashed border-muted bg-chalk text-muted")}>
          {a.district} {a.status === "active" ? a.name : "coming soon"}
        </li>
      ))}
    </ul>
  );
}

export function SeasonalCta({ fromPence }: { fromPence: number | null }) {
  return (
    <section className="wrap py-16 md:py-20">
      <div className="grid items-center gap-8 rounded-[28px] bg-zest p-8 md:p-12 lg:grid-cols-[1.2fr_1fr]">
        <div>
          <span className="kicker !text-racing">Seasonal extras</span>
          <h2 className="mt-2 text-[34px] font-extrabold leading-tight text-racing md:text-[44px]">Get your gutters ready for autumn.</h2>
          <p className="mt-2.5 text-[17px]">
            Gutter clearing and driveway cleaning{fromPence ? ` from ${formatPence(fromPence, { compact: true })}` : ""}. Add either from your account in one tap.
          </p>
        </div>
        <div className="flex flex-col items-start gap-3">
          <span className="font-display text-[28px] font-extrabold text-racing">Ready when you are.</span>
          <Link href="/book" className={buttonVariants()}>Check availability</Link>
        </div>
      </div>
    </section>
  );
}
