"use client";
import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import type { ActionResult } from "@/app/(consumer)/account/actions";
import { addDocument, documentUploadUrl, partnerMoveVisit, partnerReport, removeService, respondToOffer, saveAvailability, saveBusiness, saveCoverage, saveService, submitApplication } from "@/app/(operator)/partner-actions";
import { ActionSheet } from "@/components/portal/booking-controls";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { StatusChip } from "@/components/ui/chip";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/field";
import { formatShortDate } from "@/lib/domain/dates";
import { formatPence, splitCommission } from "@/lib/domain/money";
import type { PartnerCheck } from "@/lib/services/partner";

/* The same forms serve the application (light) and the partner app (inside a light card). */
const start0: ActionResult = { ok: false };
const Result = ({ r }: { r: ActionResult }) => (r.message ? <Notice tone={r.ok ? "success" : "error"}>{r.message}</Notice> : null);
const Then = ({ to }: { to?: string }) => (to ? <input type="hidden" name="then" value={to} /> : null);
const pounds = (p: number | null | undefined) => (p == null ? "" : (p / 100).toFixed(p % 100 ? 2 : 0));

export type Business = Partial<Record<"business_name" | "legal_form" | "company_number" | "vat_number" | "contact_name" | "contact_email" | "contact_phone" | "address_line1" | "address_line2" | "town" | "description" | "website", string | null>> & { years_experience?: number | null };
export function BusinessForm({ b, locked, then }: { b: Business; locked?: boolean; then?: string }) {
  const [state, action, pending] = useActionState(saveBusiness, start0);
  const [form, setForm] = useState(b.legal_form ?? "");
  return (
    <form action={action} className="flex flex-col gap-5">
      <Result r={state} /><Then to={then} />
      {locked ? <Notice>Your business name and registration were checked when you were approved. To change them, contact ROTA.</Notice> : null}
      <Field id="business_name" label="Business or trading name" hint="Customers see this."><Input name="business_name" required readOnly={locked} defaultValue={b.business_name ?? ""} /></Field>
      {locked ? <input type="hidden" name="legal_form" value={form} /> : null}
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="legal_form" label="Set up as"><Select name={locked ? undefined : "legal_form"} required disabled={locked} value={form} onChange={(e) => setForm(e.target.value)}><option value="">Choose</option><option value="sole_trader">Sole trader</option><option value="partnership">Partnership</option><option value="limited_company">Limited company</option><option value="llp">LLP</option><option value="other">Other</option></Select></Field>
        <Field id="company_number" label={["limited_company", "llp"].includes(form) ? "Company number" : "Company number (if any)"}><Input name="company_number" readOnly={locked} maxLength={8} defaultValue={b.company_number ?? ""} /></Field>
        <Field id="vat_number" label="VAT number (if registered)"><Input name="vat_number" readOnly={locked} maxLength={14} defaultValue={b.vat_number ?? ""} /></Field>
        <Field id="years_experience" label="Years of experience"><Input name="years_experience" inputMode="numeric" maxLength={2} defaultValue={b.years_experience ?? ""} /></Field>
        <Field id="contact_name" label="Contact name"><Input name="contact_name" autoComplete="name" required defaultValue={b.contact_name ?? ""} /></Field>
        <Field id="contact_phone" label="Phone"><Input name="contact_phone" type="tel" autoComplete="tel" required defaultValue={b.contact_phone ?? ""} /></Field>
        <Field id="contact_email" label="Email"><Input name="contact_email" type="email" autoComplete="email" required defaultValue={b.contact_email ?? ""} /></Field>
        <Field id="website" label="Website (optional)"><Input name="website" type="url" placeholder="https://" defaultValue={b.website ?? ""} /></Field>
        <Field id="address_line1" label="Business address"><Input name="address_line1" autoComplete="address-line1" required defaultValue={b.address_line1 ?? ""} /></Field>
        <Field id="address_line2" label="Address line 2 (optional)"><Input name="address_line2" autoComplete="address-line2" defaultValue={b.address_line2 ?? ""} /></Field>
        <Field id="town" label="Town"><Input name="town" autoComplete="address-level2" required defaultValue={b.town ?? ""} /></Field>
      </div>
      <Field id="description" label="About your business" hint="A few sentences customers will read when choosing you."><Textarea name="description" required minLength={30} maxLength={1000} defaultValue={b.description ?? ""} /></Field>
      <Button type="submit" size="lg" disabled={pending} className="self-start">{pending ? "Saving…" : then ? "Save and continue" : "Save"}</Button>
    </form>
  );
}

export type ServiceRow = { id: string; name: string; bookingType: string; pricing: string; unit: string | null; included: number; bps: number; mine: { status: string; active: boolean; base: number | null; unit: number; oneOff: boolean; recurring: boolean } | null };
export function ServicesEditor({ groups }: { groups: { name: string; rows: ServiceRow[] }[] }) {
  return <div className="flex flex-col gap-7">{groups.map((g) => <section key={g.name}><h2 className="mb-3 font-display text-xl font-extrabold text-racing">{g.name}</h2><ul className="divide-y divide-line rounded-[16px] border border-line bg-white">{g.rows.map((r) => <li key={r.id}><ServiceEditor r={r} /></li>)}</ul></section>)}</div>;
}
function ServiceEditor({ r }: { r: ServiceRow }) {
  const [state, action, pending] = useActionState(saveService, start0);
  const [base, setBase] = useState(pounds(r.mine?.base)), [removing, start] = useTransition(), [removed, setRemoved] = useState<ActionResult | null>(null), router = useRouter();
  const pence = /^\d{1,5}(\.\d{1,2})?$/.test(base) ? Math.round(Number(base) * 100) : null;
  const keep = pence ? splitCommission(pence, r.bps).operator : null;
  return (
    <details className="group">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold"><span>{r.name}</span><span className="flex items-center gap-2">{r.mine ? r.mine.active ? <StatusChip status={r.mine.status} /> : <StatusChip status="paused" /> : <span className="text-sm text-moss underline">Add</span>}</span></summary>
      <form action={action} className="flex flex-col gap-4 border-t border-line bg-chalk p-4">
        <Result r={state} />{removed && !removed.ok ? <Result r={removed} /> : null}
        <input type="hidden" name="product" value={r.id} /><input type="hidden" name="priced" value={r.pricing} />
        {r.pricing === "partner" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id={`b-${r.id}`} label={r.unit ? `Price for ${r.included > 1 ? `the first ${r.included} ${r.unit}s` : `1 ${r.unit}`} (£)` : "Starting price (£)"} hint={r.unit ? undefined : "For the smallest job. Bigger ones cost more automatically."}><Input name="base" inputMode="decimal" required value={base} onChange={(e) => setBase(e.target.value)} /></Field>
            {r.unit ? <Field id={`u-${r.id}`} label={`Each extra ${r.unit} (£)`}><Input name="unit" inputMode="decimal" defaultValue={pounds(r.mine?.unit)} /></Field> : null}
          </div>
        ) : <p className="text-[15px]">ROTA sets one price for this service. You see what you&apos;ll earn before you accept each job.</p>}
        <p className="text-[15px] text-muted" aria-live="polite">{keep !== null && r.pricing === "partner" ? <>You keep <b className="text-racing">{formatPence(keep)}</b> of {formatPence(pence!)}. </> : null}ROTA&apos;s commission is {r.bps / 100}%.</p>
        <fieldset className="flex flex-wrap gap-x-6"><legend className="font-semibold">I&apos;ll take</legend>
          {r.bookingType !== "recurring" ? <Checkbox id={`o-${r.id}`} name="one_off" label="One-off jobs" defaultChecked={r.mine?.oneOff ?? true} /> : null}
          {r.bookingType !== "one_off" ? <Checkbox id={`r-${r.id}`} name="recurring" label="Regular jobs" defaultChecked={r.mine?.recurring ?? true} /> : null}
          {r.mine ? <Checkbox id={`p-${r.id}`} name="paused" label="Pause new requests" defaultChecked={!r.mine.active} /> : null}
        </fieldset>
        <div className="flex flex-wrap gap-3"><Button type="submit" disabled={pending}>{pending ? "Saving…" : r.mine ? "Save" : `Add ${r.name.toLowerCase()}`}</Button>
          {r.mine ? <Button type="button" variant="ghost" disabled={removing} onClick={() => start(async () => { const x = await removeService(r.id); setRemoved(x); if (x.ok) router.refresh(); })}>Remove</Button> : null}</div>
      </form>
    </details>
  );
}

export function CoverageForm({ codes, radius, base, suggestions, then }: { codes: string[]; radius: number | null; base: string | null; suggestions: { name: string; districts: string[] }[]; then?: string }) {
  const [state, action, pending] = useActionState(saveCoverage, start0), [text, setText] = useState(codes.join(", "));
  const add = (d: string[]) => setText((x) => [...new Set([...x.split(/[,\n;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean), ...d])].join(", "));
  return (
    <form action={action} className="flex flex-col gap-5">
      <Result r={state} /><Then to={then} />
      <Field id="codes" label="Postcode areas" hint="A district such as DH1, a sector such as DH1 4, or a whole area such as NE. Separate with commas."><Textarea name="codes" value={text} onChange={(e) => setText(e.target.value)} /></Field>
      {suggestions.length ? <div role="group" aria-label="Add a region" className="-mt-2 flex flex-wrap gap-2">{suggestions.map((s) => <Button key={s.name} type="button" size="sm" variant="soft" className="min-h-11" onClick={() => add(s.districts)}>Add {s.name}</Button>)}</div> : null}
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="base" label="Or a radius from this postcode"><Input name="base" autoComplete="postal-code" defaultValue={base ?? ""} /></Field>
        <Field id="radius" label="Miles"><Input name="radius" inputMode="numeric" maxLength={2} defaultValue={radius ?? ""} /></Field>
      </div>
      <p className="text-sm text-muted">You can use both. We only send requests inside your coverage.</p>
      <Button type="submit" size="lg" disabled={pending} className="self-start">{pending ? "Saving…" : then ? "Save and continue" : "Save coverage"}</Button>
    </form>
  );
}

export function AvailabilityForm({ a, then, approved }: { a: { days: number[]; start: string; end: string; day: number | null; week: number | null; accepting: boolean }; then?: string; approved?: boolean }) {
  const [state, action, pending] = useActionState(saveAvailability, start0);
  return (
    <form action={action} className="flex flex-col gap-5">
      <Result r={state} /><Then to={then} />
      <fieldset><legend className="font-semibold">Working days</legend><div className="mt-2 flex flex-wrap gap-2">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((l, i) => <label key={l} className="grid min-h-12 min-w-14 cursor-pointer place-items-center rounded-full border-2 border-line bg-white px-3 font-semibold has-[:checked]:border-racing has-[:checked]:bg-racing has-[:checked]:text-white has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-zest"><input type="checkbox" name="days" value={i + 1} defaultChecked={a.days.includes(i + 1)} className="sr-only" />{l}</label>)}</div></fieldset>
      <div className="grid grid-cols-2 gap-5">
        <Field id="start" label="Start"><Input name="start" type="time" required defaultValue={a.start.slice(0, 5)} /></Field><Field id="end" label="Finish"><Input name="end" type="time" required defaultValue={a.end.slice(0, 5)} /></Field>
        <Field id="max_day" label="Most jobs a day"><Input name="max_day" type="number" min={1} max={200} required defaultValue={a.day ?? 4} /></Field><Field id="max_week" label="Most a week (optional)"><Input name="max_week" type="number" min={1} max={200} defaultValue={a.week ?? ""} /></Field>
      </div>
      {approved ? <Checkbox id="paused" name="paused" label="Pause all new requests. Booked jobs still go ahead." defaultChecked={!a.accepting} /> : null}
      <Button type="submit" size="lg" disabled={pending} className="self-start">{pending ? "Saving…" : then ? "Save and continue" : "Save availability"}</Button>
    </form>
  );
}

export function DocumentRow({ c }: { c: PartnerCheck }) {
  const [file, setFile] = useState<File | null>(null), [expires, setExpires] = useState(""), [result, setResult] = useState<ActionResult | null>(null), [pending, start] = useTransition(), router = useRouter();
  const send = () => start(async () => {
    if (!file) return setResult({ ok: false, message: "Choose a file first." });
    if (file.size > 10 * 1024 * 1024) return setResult({ ok: false, message: "Files can be up to 10 MB." });
    if (c.expires && !expires) return setResult({ ok: false, message: "Enter the expiry date shown on the document." });
    const u = await documentUploadUrl(file.type);
    if (!u.url || !u.path) return setResult({ ok: false, message: u.error });
    try { const put = await fetch(u.url, { method: "PUT", headers: { "content-type": file.type }, body: file }); if (!put.ok) throw new Error(String(put.status)); } catch { return setResult({ ok: false, message: "The upload didn't finish. Check your signal and try again." }); }
    const r = await addDocument(c.key, u.path, expires);
    setResult(r); if (r.ok) { setFile(null); router.refresh(); }
  });
  return (
    <li className="rounded-[16px] border border-line bg-white p-4">
      <div className="flex items-start justify-between gap-3"><div><h3 className="text-lg font-bold text-racing">{c.label}</h3>{c.description ? <p className="text-[15px] text-muted">{c.description}</p> : null}{c.for.length ? <p className="text-sm text-muted">Needed for {c.for.join(", ").toLowerCase()}.</p> : null}</div>
        <span className="shrink-0">{c.status === "missing" ? <span className="text-sm font-semibold text-error">Needed</span> : <StatusChip status={c.status === "pending" ? "review" : c.status} />}</span></div>
      {c.expiresOn ? <p className="mt-1 text-sm">{c.status === "expired" ? "Expired" : "Valid until"} {formatShortDate(c.expiresOn)}</p> : null}
      {c.note ? <Notice tone="warning" className="mt-3">{c.note}</Notice> : null}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <Field id={`f-${c.key}`} label={c.status === "missing" || c.status === "rejected" ? "File" : "Replace file"} className="min-w-0 basis-full sm:flex-1 sm:basis-0"><input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full min-w-0 text-[15px] file:mr-3 file:min-h-11 file:rounded-full file:border-0 file:bg-mist file:px-4 file:font-semibold file:text-racing" /></Field>
        {c.expires ? <Field id={`e-${c.key}`} label="Expires" className="min-w-0 flex-1 sm:flex-none"><Input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></Field> : null}
        <Button onClick={send} disabled={pending || !file}>{pending ? "Uploading…" : "Upload"}</Button>
      </div>
      {result ? <div className="mt-3"><Result r={result} /></div> : null}
    </li>
  );
}

export function SubmitForm({ ready }: { ready: boolean }) {
  const [state, action, pending] = useActionState(submitApplication, start0);
  return <form action={action} className="flex flex-col gap-3"><Result r={state} />
    <Checkbox id="terms" name="terms" required label={<>I accept the <a className="font-semibold underline" href="/legal/partner-terms" target="_blank" rel="noopener">partner terms</a>, and confirm my business is independent and responsible for its own work, tax and insurance.</>} />
    <Button type="submit" size="lg" disabled={!ready || pending} className="self-start">{pending ? "Sending…" : "Send application"}</Button></form>;
}

export function OfferButtons({ offer, earn }: { offer: string; earn: string }) {
  const [reason, setReason] = useState("");
  return <div className="flex flex-col gap-3">
    <ActionSheet label={`Accept and earn ${earn}`} variant="opPrimary" size="opXl" title="Take this job?" description="You're agreeing to do the work on the date shown. We'll ask the customer to confirm payment, then send you the address." confirm="Accept job" action={() => respondToOffer(offer, true, "")} />
    <ActionSheet label="Decline" variant="opGhost" size="op" title="Decline this request?" description="We'll offer it to someone else. It doesn't affect your other work." confirm="Decline" action={() => respondToOffer(offer, false, reason)}><Field id="dr" label="Reason (optional)"><Select value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Prefer not to say</option><option>Too busy that day</option><option>Too far away</option><option>Not a job I do</option><option>Price too low</option></Select></Field></ActionSheet>
  </div>;
}
export function PartnerMoveVisit({ job, min, max }: { job: string; min: string; max: string }) {
  const [date, setDate] = useState(""), [reason, setReason] = useState("");
  return <ActionSheet label="Move this visit" variant="opGhost" size="op" title="Move this visit" description="The customer is told straight away, with your reason." confirm="Move visit" disabled={!date || reason.trim().length < 3} action={() => partnerMoveVisit(job, date, reason)}>
    <Field id="mv-d" label="New date"><Input type="date" min={min} max={max} value={date} onChange={(e) => setDate(e.target.value)} /></Field><Field id="mv-r" label="Reason"><Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></Field></ActionSheet>;
}
export function PartnerReportForm({ request, job }: { request?: string; job?: string }) {
  const [state, action, pending] = useActionState(partnerReport, start0);
  if (state.ok) return <Result r={state} />;
  return <form action={action} className="flex flex-col gap-4"><Result r={state} /><input type="hidden" name="request" value={request ?? ""} /><input type="hidden" name="job" value={job ?? ""} />
    <Field id="pk" label="What's it about?"><Select name="kind" defaultValue={job || request ? "cannot_attend" : "other"}><option value="cannot_attend">I can&apos;t make a booked job</option><option value="access">Access or the customer&apos;s property</option><option value="damage">Damage</option><option value="payment">My earnings or a payout</option><option value="other">Something else</option></Select></Field>
    <Field id="pb" label="What happened?"><Textarea name="body" required minLength={10} maxLength={4000} /></Field><Button type="submit" size="lg" disabled={pending} className="self-start">{pending ? "Sending…" : "Send to ROTA"}</Button></form>;
}
