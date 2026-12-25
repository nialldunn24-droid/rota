import { redirect } from "next/navigation";
import { FunnelShell, FunnelTitle, SubmitBar } from "@/components/consumer/funnel-shell";
import { PendingButton } from "@/components/consumer/pending-button";
import { Notice } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { findAddresses } from "@/lib/address/provider";
import { isoWeekday } from "@/lib/domain/dates";
import { readFunnel } from "@/lib/services/funnel-state";
import { chooseAddress } from "../actions";

export const metadata = { title: "Your address" };
export const dynamic = "force-dynamic";
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export default async function AddressPage({ searchParams }: { searchParams: Promise<{ manual?: string; error?: string }> }) {
  const sp = await searchParams;
  const s = await readFunnel();
  if (!s) redirect("/book");
  const lookup = sp.manual ? { configured: true, addresses: [] } : await findAddresses(s.postcode);
  const manual = Boolean(sp.manual) || lookup.addresses.length === 0;
  const likelyDay = s.firstDate ? isoWeekday(s.firstDate) : null;
  const current = s.address;
  return (
    <FunnelShell step={2} back={`/book?postcode=${encodeURIComponent(s.postcode)}`}>
      <FunnelTitle>Which home is it?</FunnelTitle>
      {sp.error ? <Notice tone="error">{sp.error === "address" ? "Please choose your address again." : sp.error}</Notice> : null}
      <form action={chooseAddress} className="flex flex-col gap-6">
        {!manual ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">Choose your address</legend>
            {lookup.addresses.map((a) => (
              <label key={a.id} className="flex min-h-14 cursor-pointer items-center gap-3 rounded-[12px] border-[1.5px] border-line-strong bg-white px-4 has-[:checked]:border-racing has-[:checked]:bg-mist">
                <input type="radio" name="address" value={a.id} required className="size-5 accent-racing" defaultChecked={current?.uprn === a.uprn && !!a.uprn} />
                <span>{a.label}</span>
              </label>
            ))}
            <a href="/book/address?manual=1" className="flex min-h-12 items-center font-semibold text-racing underline">My address isn&apos;t listed</a>
          </fieldset>
        ) : (
          <fieldset className="flex flex-col gap-4">
            <legend className="mb-1 text-[15px] text-muted">{lookup.configured ? "Enter your address." : "Enter your address and we'll check it before your first clean."}</legend>
            <input type="hidden" name="address" value="manual" />
            <Field id="line1" label="House number and street"><Input name="line1" autoComplete="address-line1" required defaultValue={current?.source === "manual" ? current.line1 : undefined} /></Field>
            <Field id="line2" label="Address line 2 (optional)"><Input name="line2" autoComplete="address-line2" defaultValue={current?.line2 ?? undefined} /></Field>
            <Field id="town" label="Town"><Input name="town" autoComplete="address-level2" required defaultValue={current?.town ?? s.areaName?.replace(/\s*\(.*\)$/, "") ?? undefined} /></Field>
            <p className="text-[15px]">Postcode: <b>{s.postcode}</b></p>
          </fieldset>
        )}
        <fieldset className="rounded-[16px] bg-white p-5">
          <legend className="float-left mb-1 font-display text-xl font-bold text-racing">Your bin collection</legend>
          <p className="clear-both mb-4 text-[15px] text-muted">We couldn&apos;t verify this from your council, so please confirm. We clean after collection day.</p>
          <div className="flex flex-wrap gap-2">
            {likelyDay ? <DayRadio value={String(likelyDay)} label={DAYS[likelyDay - 1]!} defaultChecked={s.collectionDay === likelyDay} /> : null}
            <DayRadio value="other" label="Other day" defaultChecked={!!s.collectionDay && s.collectionDay !== likelyDay} />
            <DayRadio value="unknown" label="Not sure" defaultChecked={!s.collectionDay} />
          </div>
          <Field id="other_day" label="If another day, which?" className="mt-4">
            <Select name="other_day" defaultValue={s.collectionDay && s.collectionDay !== likelyDay ? String(s.collectionDay) : ""}>
              <option value="">Choose a day</option>
              {DAYS.slice(0, 6).map((d, i) => <option key={d} value={i + 1}>{d}</option>)}
            </Select>
          </Field>
        </fieldset>
        <SubmitBar><PendingButton size="lg" className="w-full">Continue</PendingButton></SubmitBar>
      </form>
    </FunnelShell>
  );
}

function DayRadio({ value, label, defaultChecked }: { value: string; label: string; defaultChecked?: boolean }) {
  return (
    <label className="inline-flex min-h-12 cursor-pointer items-center rounded-full border-[1.5px] border-line-strong px-5 font-semibold has-[:checked]:border-racing has-[:checked]:bg-racing has-[:checked]:text-white has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-zest">
      <input type="radio" name="collection" value={value} defaultChecked={defaultChecked} className="sr-only" />{label}
    </label>
  );
}
