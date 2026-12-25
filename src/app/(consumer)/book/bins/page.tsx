import { redirect } from "next/navigation";
import { FunnelShell, FunnelTitle, SubmitBar } from "@/components/consumer/funnel-shell";
import { PendingButton } from "@/components/consumer/pending-button";
import { Bin } from "@/components/shared/brand";
import { Notice } from "@/components/ui/card";
import { Select } from "@/components/ui/field";
import { formatPence } from "@/lib/domain/money";
import { priceTable } from "@/lib/services/booking";
import { readFunnel } from "@/lib/services/funnel-state";
import { chooseBins } from "../actions";

export const metadata = { title: "Your bins" };
export const dynamic = "force-dynamic";

export default async function BinsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const s = await readFunnel();
  if (!s) redirect("/book");
  if (!s.address) redirect("/book/address");
  const prices = await priceTable(s.sector);
  const p1 = prices.get(1)!, p2 = prices.get(2)!, p3 = prices.get(3)!;
  const saving2 = p1 * 2 - p2;
  const options = [
    { value: "1", title: "One bin", sub: "General waste only", price: formatPence(p1, { compact: true }), bins: ["green"] as const },
    { value: "2", title: "Two bins", sub: saving2 > 0 ? `Most popular · save ${formatPence(saving2, { compact: true })}` : "Most popular", price: formatPence(p2, { compact: true }), bins: ["green", "blue"] as const },
    { value: "3plus", title: "Three or more", sub: `${formatPence(Math.round(p3 / 3), { compact: true })} a bin`, price: `${formatPence(p3, { compact: true })}+`, bins: ["green", "blue", "black"] as const },
  ];
  const sel = s.bins ? (s.bins >= 3 ? "3plus" : String(s.bins)) : "2";
  return (
    <FunnelShell step={3} back="/book/address">
      <FunnelTitle sub="Wheelie bins only. Boxes and caddies aren't included.">How many bins do you have?</FunnelTitle>
      {sp.error ? <Notice tone="error">Choose how many bins you have.</Notice> : null}
      <form action={chooseBins} className="flex flex-col gap-3">
        <fieldset className="flex flex-col gap-3">
          <legend className="sr-only">Number of bins</legend>
          {options.map((o) => (
            <label key={o.value} className="flex min-h-[88px] cursor-pointer items-center gap-4 rounded-[16px] border-[1.5px] border-line-strong bg-white px-4 py-3 has-[:checked]:border-[2.5px] has-[:checked]:border-racing has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-zest">
              <input type="radio" name="bins" value={o.value} defaultChecked={sel === o.value} className="sr-only" />
              <span className="flex w-[72px] shrink-0 items-end justify-center gap-0.5" aria-hidden>{o.bins.map((c, i) => <Bin key={i} colour={c} height={52} />)}</span>
              <span className="flex-1"><span className="block font-display text-xl font-bold">{o.title}</span><span className="text-[15px] text-muted">{o.sub}</span></span>
              <span className="font-display text-2xl font-extrabold text-racing">{o.price}</span>
            </label>
          ))}
        </fieldset>
        <label className="flex items-center gap-3 text-[15px]">
          <span>If three or more, how many?</span>
          <Select name="bins_count" defaultValue={String(s.bins && s.bins >= 3 ? s.bins : 3)} className="w-24">
            {[3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </label>
        <SubmitBar><PendingButton size="lg" className="w-full">Continue</PendingButton></SubmitBar>
      </form>
    </FunnelShell>
  );
}
