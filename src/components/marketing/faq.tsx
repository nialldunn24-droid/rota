import { formatPence } from "@/lib/domain/money";
import { cn } from "@/lib/utils";

export type FaqItem = { q: string; a: string };

export function buildFaq(): FaqItem[] {
  return [
    { q: "Who actually does the work?", a: "An independent local business that has joined ROTA as a partner. You'll see their name before the work goes ahead. ROTA is the marketplace: we handle the booking, the payment and any problems, but we don't employ the people who do the job." },
    { q: "What does ROTA check about partners?", a: "It depends on the service. Everyone's identity and right to work are checked, and most services need public liability insurance. Home cleaning also needs a basic DBS check. Each service page lists what applies, and new work stops if a document expires." },
    { q: "When do I pay?", a: "Not before a partner accepts. One-off jobs are paid by card, or by Direct Debit after the job if you already have one with us. Regular services are taken by Direct Debit after each completed visit. Bin rounds are one monthly Direct Debit." },
    { q: "Can I have several services at once?", a: "Yes. Each has its own partner, dates and price, all in one account. Pausing or cancelling one doesn't affect the others." },
    { q: "Can I pause, move or skip a visit?", a: "Yes, from your account up to the cut-off shown on the booking. Skipped visits on pay-per-visit services aren't charged." },
    { q: "What if nobody accepts my request?", a: "We try other suitable partners. If no one can do it, we tell you and close the request. You won't have been charged." },
    { q: "What if the partner doesn't turn up, or the job isn't right?", a: "Report it from the booking. Our team follows it up with the partner, and their pay for that visit is held while it's open. We can arrange for the job to be put right, another partner, or a refund." },
    { q: "How do I cancel?", a: "In your account. Requests that haven't been paid for can be cancelled at any time. After that, each booking shows its cut-off. Regular services have no minimum term and no cancellation fee." },
    { q: "Where does ROTA work?", a: "We're starting in the North East of England and opening more areas as partners join. Enter your postcode to see what's covered today, or ask to be told when a service arrives." },
  ];
}

export function buildBinFaq(p: { intervalWeeks: number; skip_cutoff_hours: number; max_skips_per_year: number; one_off_cancel_cutoff_hours: number },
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
