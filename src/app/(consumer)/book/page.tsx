import { Check, Loader2, MapPin } from "lucide-react";
import Link from "next/link";
import { FunnelShell, FunnelTitle, SubmitBar } from "@/components/consumer/funnel-shell";
import { PendingButton } from "@/components/consumer/pending-button";
import { Notice } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { formatDay } from "@/lib/domain/dates";
import { normalisePostcode } from "@/lib/domain/postcode";
import { areaStats } from "@/lib/services/area-stats";
import { lookupPostcode } from "@/lib/postcode/postcodes-io";
import { checkAvailability } from "@/lib/services/booking";
import { confirmPostcode, joinWaitlistAction } from "./actions";

export const metadata = { title: "Check availability" };
export const dynamic = "force-dynamic";

type SP = Promise<{ postcode?: string; error?: string; joined?: string; operator?: string }>;

export default async function BookPostcodePage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const formatted = normalisePostcode(sp.postcode);
  // Postcodes.io confirms the postcode exists. If it is unreachable we carry on
  // with the format check alone rather than block bookings.
  const lookup = formatted ? await lookupPostcode(formatted) : null;
  const unknown = lookup ? !lookup.ok && lookup.reason === "not_found" : false;
  const pc = unknown ? null : formatted;
  const invalid = sp.error === "postcode" || (sp.postcode && !formatted);
  const av = pc ? await checkAvailability(pc) : null;
  const stats = av?.available ? await areaStats(pc!, av.route_template_id, av.first_date) : null;

  if (av && !av.available) {
    return (
      <FunnelShell step={1} back="/book">
        <FunnelTitle>Not on your street yet.</FunnelTitle>
        <PostcodeInput value={pc!} readOnly />
        <Notice tone="info">
          We don&apos;t have a cleaner with space in <b>{av.sector ? av.sector.split(" ")[0] : pc}</b> yet. We only open where we can promise a reliable service.
        </Notice>
        {sp.joined ? (
          <Notice tone="success" title={sp.joined === "operator" ? "Thanks, we'll be in touch." : "You're on the list."}>
            {sp.joined === "operator" ? "We'll contact you when we're recruiting cleaners near you." : "We'll email you as soon as a cleaner has space on your street."}
          </Notice>
        ) : (
          <form action={joinWaitlistAction} className="flex flex-col gap-4">
            <input type="hidden" name="postcode" value={pc!} />
            {sp.operator ? <input type="hidden" name="operator" value="1" /> : null}
            <Field id="wl-email" label={sp.operator ? "Your email" : "Email me when you arrive"} error={sp.error === "email" ? "Enter a full email address, like name@example.com" : null}>
              <Input name="email" type="email" autoComplete="email" required />
            </Field>
            {av.waitlist_count > 0 ? (
              <p className="text-[15px] text-muted">Each sign-up helps us bring a cleaner to your area sooner. {av.waitlist_count} {av.waitlist_count === 1 ? "neighbour is" : "neighbours are"} waiting in {av.sector?.split(" ")[0]}.</p>
            ) : <p className="text-[15px] text-muted">Each sign-up helps us bring a cleaner to your area sooner.</p>}
            <PendingButton size="lg" className="w-full">{sp.operator ? "Register my interest" : "Join the waitlist"}</PendingButton>
            {!sp.operator ? <Link href={`/book?postcode=${encodeURIComponent(pc!)}&operator=1`} className="flex min-h-12 items-center justify-center font-semibold text-racing underline">I&apos;m a cleaner and want to work here</Link> : null}
          </form>
        )}
      </FunnelShell>
    );
  }

  if (av?.available) {
    return (
      <FunnelShell step={1} back="/">
        <FunnelTitle>Where are your bins?</FunnelTitle>
        <form action={confirmPostcode} className="flex flex-col gap-5">
          <PostcodeInput value={pc!} />
          <div className="rounded-[16px] border-2 border-success bg-white p-5" role="status">
            <p className="flex items-center gap-2 font-display text-xl font-bold text-success"><Check className="size-6" aria-hidden /> Good news, we cover you</p>
            {av.first_date ? (
              <p className="mt-2 text-[15px]">Next available clean: <b>{formatDay(av.first_date)}</b>.
                {stats?.bookedPct !== null && stats?.bookedPct !== undefined ? ` Cleaners in ${av.sector?.split(" ")[0]} are booked for ${stats.bookedPct}% of that route.` : ""}</p>
            ) : null}
          </div>
          {stats && stats.neighbours > 0 ? (
            <p className="flex items-center gap-2 text-[15px] text-muted"><MapPin className="size-5 text-moss" aria-hidden />
              {stats.neighbours} {stats.neighbours === 1 ? "neighbour" : "neighbours"} in {pc} already {stats.neighbours === 1 ? "uses" : "use"} Rota.</p>
          ) : null}
          <SubmitBar><PendingButton size="lg" className="w-full" pendingText="Checking…">Continue</PendingButton></SubmitBar>
        </form>
      </FunnelShell>
    );
  }

  return (
    <FunnelShell step={1} back="/">
      <FunnelTitle sub="We'll check a local cleaner has space on your street.">Where are your bins?</FunnelTitle>
      <form method="get" action="/book" className="flex flex-col gap-5">
        <Field id="postcode" label="Postcode" error={unknown ? "We couldn't find that postcode. Check it and try again." : invalid ? "Enter a full UK postcode, like DH1 4EL" : null}>
          <Input name="postcode" autoComplete="postal-code" autoCapitalize="characters" required defaultValue={sp.postcode} className="text-xl uppercase" />
        </Field>
        <SubmitBar><PendingButton size="lg" className="w-full" pendingText="Checking availability…"><Loader2 className="hidden" aria-hidden />Check availability</PendingButton></SubmitBar>
      </form>
    </FunnelShell>
  );
}

function PostcodeInput({ value, readOnly }: { value: string; readOnly?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="postcode" className="text-[15px] font-semibold">Postcode</label>
      <div className="flex gap-2">
        <Input id="postcode" name="postcode" defaultValue={value} readOnly={readOnly} className="text-xl uppercase" autoComplete="postal-code" />
        <Link href="/book" className="flex min-h-12 shrink-0 items-center rounded-full px-4 font-semibold text-racing underline">Change</Link>
      </div>
    </div>
  );
}
