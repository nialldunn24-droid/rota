"use client";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import type { ActionResult } from "@/app/(consumer)/account/actions";
import { cancelBooking, changeFrequency, frequencyPrice, leaveReview, moveVisit, pausePlan, removeProperty, replyTicket, reportProblem, resumePlan, saveProperty, sendMessage, skipVisit, startPayment } from "@/app/(consumer)/account/booking-actions";
import { Choice } from "@/components/consumer/question";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { formatDay } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";

const start0: ActionResult = { ok: false };

/** A button that opens a sheet, runs one action and shows the result in place. */
export function ActionSheet({ label, title, description, confirm, action, children, variant = "secondary", size = "sm", danger, disabled }: {
  label: string; title: string; description?: string; confirm: string; action: () => Promise<ActionResult>; children?: React.ReactNode; variant?: ButtonProps["variant"]; size?: ButtonProps["size"]; danger?: boolean; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false), [result, setResult] = useState<ActionResult | null>(null), [pending, start] = useTransition(), router = useRouter();
  return (
    <>
      <Button variant={variant} size={size} className="min-h-11" onClick={() => { setResult(null); setOpen(true); }}>{label}</Button>
      <Modal open={open} onOpenChange={setOpen} title={title} description={description}>
        {result ? <Notice tone={result.ok ? "success" : "error"} className="mb-4">{result.message}</Notice> : null}
        {result?.ok ? <Button className="w-full" onClick={() => setOpen(false)}>Done</Button> : (
          <div className="flex flex-col gap-4">{children}
            <Button size="lg" variant={danger ? "danger" : "primary"} disabled={pending || disabled} onClick={() => start(async () => { const r = await action(); setResult(r); if (r.ok) router.refresh(); })}>{pending ? "Working…" : confirm}</Button>
            <Button size="lg" variant="ghost" onClick={() => setOpen(false)}>Not now</Button>
          </div>
        )}
      </Modal>
    </>
  );
}

export function PausePlan({ sub, min, max }: { sub: string; min: string; max: string }) {
  const [until, setUntil] = useState("");
  return <ActionSheet label="Pause" title="Pause this service" description="Your other services carry on." confirm="Pause" disabled={!until} action={() => pausePlan(sub, until)}><Field id="until" label="Pause until" hint="Up to six months. A visit that's too close to change still goes ahead."><Input type="date" min={min} max={max} value={until} onChange={(e) => setUntil(e.target.value)} /></Field></ActionSheet>;
}
export function ResumePlan({ sub }: { sub: string }) {
  return <ActionSheet label="Resume" variant="primary" title="Start visits again?" confirm="Resume" action={() => resumePlan(sub)} />;
}
export function ChangeFrequency({ sub, current, options }: { sub: string; current: string | null; options: { id: string; label: string }[] }) {
  const [id, setId] = useState(""), [price, setPrice] = useState<number | null>(null), [busy, start] = useTransition();
  const others = options.filter((o) => o.id !== current);
  if (!others.length) return null;
  const pick = (v: string) => { setId(v); setPrice(null); start(async () => setPrice(await frequencyPrice(sub, v))); };
  return (
    <ActionSheet label="Change how often" title="How often?" confirm={price ? `Change to ${formatPence(price)} a visit` : "Change"} disabled={!price || busy} action={() => changeFrequency(sub, id, price ?? 0)}>
      <fieldset><legend className="sr-only">Frequency</legend><div className="grid gap-2">{others.map((o) => <Choice key={o.id} name="freq" checked={id === o.id} onChange={() => pick(o.id)}>{o.label}</Choice>)}</div></fieldset>
      <p aria-live="polite" className="text-[15px]">{busy ? "Checking the price…" : price ? <>Each visit will be <b>{formatPence(price)}</b>. Your next visit stays where it is.</> : null}</p>
    </ActionSheet>
  );
}
export function MoveVisit({ job, dates, current }: { job: string; dates: string[]; current: string }) {
  const [date, setDate] = useState("");
  return <ActionSheet label="Move" title={`Move ${formatDay(current)}`} description="These are the days your partner is free." confirm="Move visit" disabled={!date} action={() => moveVisit(job, date)}>
    <Field id="move" label="New date"><Select value={date} onChange={(e) => setDate(e.target.value)}><option value="">Choose a date</option>{dates.filter((d) => d !== current).map((d) => <option key={d} value={d}>{formatDay(d)}</option>)}</Select></Field></ActionSheet>;
}
export function SkipVisit({ job, date }: { job: string; date: string }) {
  return <ActionSheet label="Skip" variant="ghost" title={`Skip ${formatDay(date)}?`} description="You won't be charged for this visit. The one after goes ahead." confirm="Skip visit" action={() => skipVisit(job)} />;
}
export function CancelBooking({ request, recurring, note }: { request: string; recurring: boolean; note: string }) {
  const [reason, setReason] = useState("");
  return <ActionSheet label={recurring ? "Cancel service" : "Cancel booking"} variant="dangerOutline" danger title={recurring ? "Cancel this service?" : "Cancel this booking?"} description={note} confirm={recurring ? "Cancel service" : "Cancel booking"} action={() => cancelBooking(request, reason)}>
    <Field id="why" label="Mind telling us why? (optional)"><Textarea value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></Field></ActionSheet>;
}
export function RemoveProperty({ id, name }: { id: string; name: string }) {
  return <ActionSheet label="Remove" variant="ghost" danger title={`Remove ${name}?`} description="Past bookings stay in your history." confirm="Remove home" action={() => removeProperty(id)} />;
}

export function PayButton({ request, label }: { request: string; label: string }) {
  const [state, action, pending] = useActionState(startPayment, start0);
  return <form action={action} className="flex flex-col gap-3"><input type="hidden" name="request" value={request} />
    {state.message ? <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice> : null}<Button type="submit" size="lg" variant="zest" disabled={pending} className="self-start">{pending ? "Opening…" : label}</Button></form>;
}

/** Shared by customers and partners: the action decides who is speaking. */
export function MessageForm({ request, to, dark, action: send = sendMessage }: { request: string; to: string; dark?: boolean; action?: (s: ActionResult, f: FormData) => Promise<ActionResult> }) {
  const [state, action, pending] = useActionState(send, start0), ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state.ok) ref.current?.reset(); }, [state]);
  return (
    <form ref={ref} action={action} className="mt-4 flex flex-col gap-3">
      <input type="hidden" name="request" value={request} />
      <label htmlFor="message" className="font-semibold">Message {to}</label>
      <Textarea id="message" name="body" required maxLength={2000} className="min-h-20" />
      <Button type="submit" variant={dark ? "zest" : "primary"} disabled={pending} className="self-start">{pending ? "Sending…" : "Send"}</Button>
      {state.message ? <p role="status" className={state.ok ? "font-semibold" : dark ? "font-semibold text-[#F2B8B5]" : "font-semibold text-error"}>{state.message}</p> : null}
    </form>
  );
}

export function ReviewForm({ job, partner }: { job: string; partner: string }) {
  const [state, action, pending] = useActionState(leaveReview, start0);
  if (state.ok) return <Notice tone="success">{state.message}</Notice>;
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="job" value={job} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <fieldset><legend className="font-semibold">How did {partner} do?</legend>
        <div className="mt-2 flex gap-2">{[1, 2, 3, 4, 5].map((n) => <label key={n} className="grid size-12 cursor-pointer place-items-center rounded-full border-2 border-line bg-white font-display text-xl font-bold has-[:checked]:border-racing has-[:checked]:bg-zest has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-zest"><input type="radio" name="rating" value={n} required className="sr-only" aria-label={`${n} out of 5`} />{n}</label>)}</div>
      </fieldset>
      <Field id="comment" label="What was good, or could be better? (optional)" hint="Shown publicly with your first name."><Textarea name="comment" maxLength={1000} /></Field>
      <Button type="submit" disabled={pending} className="self-start">{pending ? "Sending…" : "Leave review"}</Button>
    </form>
  );
}

const KIND_LABELS: [string, string][] = [["quality", "The job wasn't done properly"], ["no_show", "The partner didn't turn up"], ["damage", "Something was damaged"], ["payment", "A payment or refund"], ["cancellation", "Cancelling or changing a booking"], ["access", "Getting into the property"], ["other", "Something else"]];
export function ReportForm({ request, job, kind }: { request?: string; job?: string; kind?: string }) {
  const [state, action, pending] = useActionState(reportProblem, start0);
  return (
    <form action={action} className="flex flex-col gap-5">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <input type="hidden" name="request" value={request ?? ""} /><input type="hidden" name="job" value={job ?? ""} />
      <Field id="kind" label="What's it about?"><Select name="kind" defaultValue={kind ?? (request ? "quality" : "other")}>{KIND_LABELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
      <Field id="body" label="What happened?"><Textarea name="body" required minLength={10} maxLength={4000} className="min-h-36" /></Field>
      <Button type="submit" size="lg" disabled={pending} className="self-start">{pending ? "Sending…" : "Send to ROTA"}</Button>
    </form>
  );
}
export function TicketReply({ ticket, action: send = replyTicket, dark }: { ticket: string; dark?: boolean; action?: (s: ActionResult, f: FormData) => Promise<ActionResult> }) {
  const [state, action, pending] = useActionState(send, start0), ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state.ok) ref.current?.reset(); }, [state]);
  return <form ref={ref} action={action} className="flex flex-col gap-3"><input type="hidden" name="ticket" value={ticket} /><label htmlFor="reply" className="font-semibold">Reply</label><Textarea id="reply" name="body" required maxLength={4000} />
    {state.message ? <p role="status" className="font-semibold">{state.message}</p> : null}<Button type="submit" variant={dark ? "zest" : "primary"} disabled={pending} className="self-start">{pending ? "Sending…" : "Send"}</Button></form>;
}

export type HomeDetails = { id?: string; postcode?: string; address_line1?: string; address_line2?: string | null; town?: string | null; label?: string | null; property_type?: string | null; bedrooms?: number | null; notes?: string | null; instructions?: string | null; gate_code?: string | null; hazards?: string | null };
export function PropertyForm({ home }: { home: HomeDetails }) {
  const [state, action, pending] = useActionState(saveProperty, start0);
  return (
    <form action={action} className="flex flex-col gap-5">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <input type="hidden" name="id" value={home.id ?? ""} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="p-line1" label="House number and street"><Input name="address_line1" autoComplete="address-line1" required defaultValue={home.address_line1} /></Field>
        <Field id="p-line2" label="Flat or building (optional)"><Input name="address_line2" autoComplete="address-line2" defaultValue={home.address_line2 ?? ""} /></Field>
        <Field id="p-town" label="Town"><Input name="town" autoComplete="address-level2" required defaultValue={home.town ?? ""} /></Field>
        <Field id="p-pc" label="Postcode"><Input name="postcode" autoComplete="postal-code" required defaultValue={home.postcode} /></Field>
        <Field id="p-label" label="Name (optional)" hint="Such as Home, or Mum's."><Input name="label" maxLength={60} defaultValue={home.label ?? ""} /></Field>
        <Field id="p-type" label="Type" hint="Helps partners prepare."><Select name="property_type" defaultValue={home.property_type ?? ""}><option value="">Prefer not to say</option><option value="detached">Detached</option><option value="semi_detached">Semi-detached</option><option value="terraced">Terraced</option><option value="flat">Flat</option><option value="bungalow">Bungalow</option><option value="other">Other</option></Select></Field>
        <Field id="p-beds" label="Bedrooms (optional)"><Input name="bedrooms" type="number" min={0} max={20} inputMode="numeric" defaultValue={home.bedrooms ?? ""} /></Field>
        <Field id="p-gate" label="Gate code (optional)"><Input name="gate_code" autoComplete="off" maxLength={40} defaultValue={home.gate_code ?? ""} /></Field>
      </div>
      <Field id="p-access" label="Access instructions (optional)" hint="Shared only with the partner doing a confirmed job, close to the visit."><Textarea name="instructions" maxLength={1000} defaultValue={home.instructions ?? ""} /></Field>
      <Field id="p-haz" label="Anything to watch out for? (optional)"><Input name="hazards" maxLength={500} defaultValue={home.hazards ?? ""} /></Field>
      <Field id="p-notes" label="Your own notes (optional)" hint="Only you and ROTA support see these."><Textarea name="notes" maxLength={1000} defaultValue={home.notes ?? ""} /></Field>
      <Button type="submit" size="lg" disabled={pending} className="self-start">{pending ? "Saving…" : "Save home"}</Button>
    </form>
  );
}
