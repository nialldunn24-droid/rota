"use client";
import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea, Checkbox } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { formatPence } from "@/lib/domain/money";
import { cancelOneOff, cancelPlan, changeBins, skipClean, updateAccess, updatePreferences, updateProfile, type ActionResult } from "@/app/(consumer)/account/actions";

function useAction() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const router = useRouter();
  const run = (fn: () => Promise<ActionResult>, after?: () => void) => start(async () => {
    const r = await fn();
    setResult(r);
    if (r.ok) { after?.(); router.refresh(); }
  });
  return { pending, result, run, setResult };
}

export function SkipButton({ jobId, dateLabel, disabledReason, dark }: { jobId: string; dateLabel: string; disabledReason?: string; dark?: boolean }) {
  const [open, setOpen] = useState(false);
  const { pending, result, run, setResult } = useAction();
  return (
    <>
      <Button variant={dark ? "zest" : "secondary"} onClick={() => { setResult(null); setOpen(true); }} disabled={Boolean(disabledReason)} title={disabledReason}>Skip this clean</Button>
      {disabledReason ? <span className="sr-only">{disabledReason}</span> : null}
      <Modal open={open} onOpenChange={setOpen} title={`Skip ${dateLabel}?`} description="We won't clean on this date. Your monthly price stays the same.">
        {result ? <Notice tone={result.ok ? "success" : "error"} className="mb-4">{result.message}</Notice> : null}
        {result?.ok ? <Button className="w-full" onClick={() => setOpen(false)}>Done</Button> : (
          <div className="flex flex-col gap-3">
            <Button size="lg" onClick={() => run(() => skipClean(jobId))} disabled={pending}>{pending ? "Skipping…" : "Yes, skip this clean"}</Button>
            <Button size="lg" variant="ghost" onClick={() => setOpen(false)}>Keep my clean</Button>
          </div>
        )}
      </Modal>
    </>
  );
}

export function ChangeBins({ subscriptionId, current, prices, label = "Change bins", variant = "secondary" }: {
  subscriptionId: string; current: number; prices: Record<number, number>; label?: string; variant?: "secondary" | "zest" | "soft";
}) {
  const [open, setOpen] = useState(false);
  const [bins, setBins] = useState(Math.min(current + 1, 10));
  const { pending, result, run, setResult } = useAction();
  const price = prices[bins];
  return (
    <>
      <Button variant={variant} onClick={() => { setResult(null); setOpen(true); }}>{label}</Button>
      <Modal open={open} onOpenChange={setOpen} title="Change your bins" description={`You have ${current} ${current === 1 ? "bin" : "bins"} now.`}>
        {result ? <Notice tone={result.ok ? "success" : "error"} className="mb-4">{result.message}</Notice> : null}
        {result?.ok ? <Button className="w-full" onClick={() => setOpen(false)}>Done</Button> : (
          <div className="flex flex-col gap-4">
            <Field id="bins" label="Number of bins">
              <Select value={bins} onChange={(e) => setBins(Number(e.target.value))}>
                {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n} {n === 1 ? "bin" : "bins"}{prices[n] ? `: ${formatPence(prices[n]!, { compact: true })}/month` : ""}</option>)}
              </Select>
            </Field>
            {price ? <p className="text-[15px]">New price <b>{formatPence(price, { compact: true })} a month</b>, from your next payment. We&apos;ll confirm by email at least 10 working days before it changes.</p> : null}
            <Button size="lg" disabled={pending || bins === current} onClick={() => run(() => changeBins(subscriptionId, bins))}>{pending ? "Saving…" : "Confirm change"}</Button>
          </div>
        )}
      </Modal>
    </>
  );
}

export function CancelPlan({ subscriptionId }: { subscriptionId: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const { pending, result, run, setResult } = useAction();
  return (
    <>
      <Button variant="dangerOutline" onClick={() => { setResult(null); setOpen(true); }}>Cancel subscription</Button>
      <Modal open={open} onOpenChange={setOpen} title="Cancel your plan?" description="We'll stop all future cleans and cancel your Direct Debit. There's no fee.">
        {result ? <Notice tone={result.ok ? "success" : "error"} className="mb-4">{result.message}</Notice> : null}
        {result?.ok ? <Button className="w-full" onClick={() => setOpen(false)}>Close</Button> : (
          <div className="flex flex-col gap-4">
            <Field id="reason" label="Mind telling us why? (optional)"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field>
            <Button size="lg" variant="danger" disabled={pending} onClick={() => run(() => cancelPlan(subscriptionId, reason))}>{pending ? "Cancelling…" : "Cancel my plan"}</Button>
            <Button size="lg" variant="ghost" onClick={() => setOpen(false)}>Keep my plan</Button>
          </div>
        )}
      </Modal>
    </>
  );
}

export function CancelOneOff({ orderId }: { orderId: string }) {
  const { pending, result, run } = useAction();
  if (result?.ok) return <Notice tone="success">{result.message}</Notice>;
  return (
    <div className="flex flex-col gap-2">
      {result ? <Notice tone="error">{result.message}</Notice> : null}
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(() => cancelOneOff(orderId))}>{pending ? "Cancelling…" : "Cancel booking"}</Button>
    </div>
  );
}

export function AccessForm({ propertyId, instructions, gateCode, hazards }: { propertyId: string; instructions: string | null; gateCode: string | null; hazards: string | null }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(updateAccess, { ok: false });
  return (
    <form action={action} className="flex flex-col gap-4">
      {state.message ? <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice> : null}
      <input type="hidden" name="propertyId" value={propertyId} />
      <Field id="instructions" label="Where are your bins?" hint="For example: down the side passage, green gate."><Textarea name="instructions" defaultValue={instructions ?? ""} maxLength={1000} /></Field>
      <Field id="gateCode" label="Gate or bin store code (optional)"><Input name="gateCode" defaultValue={gateCode ?? ""} maxLength={40} autoComplete="off" /></Field>
      <Field id="hazards" label="Anything to watch out for? (optional)" hint="Dogs, steps, a loose paving slab."><Input name="hazards" defaultValue={hazards ?? ""} maxLength={500} /></Field>
      <Button type="submit" disabled={pending} className="self-start">{pending ? "Saving…" : "Save instructions"}</Button>
    </form>
  );
}

export function ProfileForm({ fullName, phone, email }: { fullName: string; phone: string | null; email: string | null }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(updateProfile, { ok: false });
  return (
    <form action={action} className="flex flex-col gap-4">
      {state.message ? <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice> : null}
      <Field id="fullName" label="Full name"><Input name="fullName" defaultValue={fullName} autoComplete="name" required /></Field>
      <Field id="phone" label="Mobile" hint="For texts the evening before each clean."><Input name="phone" type="tel" defaultValue={phone ?? ""} autoComplete="tel" required /></Field>
      <Field id="emailRO" label="Email" hint="To change your sign-in email, contact us."><Input defaultValue={email ?? ""} readOnly /></Field>
      <Button type="submit" disabled={pending} className="self-start">{pending ? "Saving…" : "Save details"}</Button>
    </form>
  );
}

export type Prefs = { transactional_sms: boolean; transactional_email: boolean; whatsapp_opt_in: boolean; marketing_email: boolean; marketing_sms: boolean };
export function PreferencesForm({ prefs, wording }: { prefs: Prefs; wording: string }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(updatePreferences, { ok: false });
  return (
    <form action={action} className="flex flex-col gap-2">
      {state.message ? <Notice tone={state.ok ? "success" : "error"} className="mb-2">{state.message}</Notice> : null}
      <fieldset>
        <legend className="mb-1 font-semibold">Service messages</legend>
        <p className="mb-1 text-sm text-muted">Reminders, completion photos and anything about your account.</p>
        <Checkbox id="transactional_sms" name="transactional_sms" label="Text messages" defaultChecked={prefs.transactional_sms} />
        <Checkbox id="transactional_email" name="transactional_email" label="Email" defaultChecked={prefs.transactional_email} />
        <Checkbox id="whatsapp_opt_in" name="whatsapp_opt_in" label="WhatsApp instead of text, where available" defaultChecked={prefs.whatsapp_opt_in} />
      </fieldset>
      <fieldset className="mt-4">
        <legend className="mb-1 font-semibold">Offers</legend>
        <p className="mb-1 text-sm text-muted">{wording}</p>
        <Checkbox id="marketing_email" name="marketing_email" label="Offers by email" defaultChecked={prefs.marketing_email} />
        <Checkbox id="marketing_sms" name="marketing_sms" label="Offers by text" defaultChecked={prefs.marketing_sms} />
      </fieldset>
      <Button type="submit" disabled={pending} className="mt-3 self-start">{pending ? "Saving…" : "Save preferences"}</Button>
    </form>
  );
}
