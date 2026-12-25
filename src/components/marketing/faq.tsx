import { formatPence } from "@/lib/domain/money";
import { cn } from "@/lib/utils";

export type FaqItem = { q: string; a: string };

export function buildFaq(p: { intervalWeeks: number; skip_cutoff_hours: number; max_skips_per_year: number; one_off_cancel_cutoff_hours: number },
  price: { one: number; extraBin: number | null }): FaqItem[] {
  return [
    { q: "Do you take the bins away?", a: "No. We clean your bins where they are, usually right after your council collection, and leave them where we found them." },
    { q: "Do I need to be in?", a: "No. Just leave your bins somewhere we can reach them by 8am on your clean day. Add a gate code or notes in your account if we need them." },
    { q: "How often do you clean?", a: `Every ${p.intervalWeeks} weeks, on the same weekday. We text you the evening before, and you get a photo when it's done.` },
    { q: "How much does it cost?", a: `From ${formatPence(price.one, { compact: true })} a month for one bin, paid by Direct Debit.${price.extraBin ? ` Each extra bin beyond three is ${formatPence(price.extraBin, { compact: true })}.` : ""} Nothing else is charged unless you approve it.` },
    { q: "Can I skip a clean?", a: `Yes, up to ${p.max_skips_per_year} times in any 12 months. Skip from your account up to ${p.skip_cutoff_hours} hours before the clean.` },
    { q: "How do I cancel?", a: "Cancel in your account at any time. There's no contract and no cancellation fee. We stop future cleans and cancel your Direct Debit." },
    { q: "Is the water safe for drains?", a: "We use biodegradable cleaning products and collect our waste water rather than leaving it in the street." },
    { q: "What if a bin wasn't accessible?", a: "Your cleaner records why, with a photo where possible, and we let you know straight away so you can fix it for next time." },
    { q: "How is my Direct Debit protected?", a: "Payments are taken by GoCardless and covered by the Direct Debit Guarantee. We tell you at least 10 working days before any change to the amount or date." },
    { q: "Can I book gutter or driveway cleaning?", a: `Yes, from your account. You see the price first and nothing is booked until you approve it. Cancel a one-off up to ${p.one_off_cancel_cutoff_hours} hours before.` },
  ];
}

/** Native <details>: keyboard and screen-reader accessible without JavaScript. */
export function Faq({ items, className }: { items: FaqItem[]; className?: string }) {
  return (
    <div className={cn("border-t border-line", className)}>
      {items.map((f) => (
        <details key={f.q} className="group border-b border-line">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-4 font-semibold [&::-webkit-details-marker]:hidden">
            <span>{f.q}</span>
            <span aria-hidden className="text-xl transition-transform group-open:rotate-45">+</span>
          </summary>
          <p className="pb-5 pr-8 text-[16px] leading-relaxed text-ink/85">{f.a}</p>
        </details>
      ))}
    </div>
  );
}
