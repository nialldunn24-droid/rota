import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { formatPence } from "@/lib/domain/money";
import { cn } from "@/lib/utils";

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
