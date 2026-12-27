"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { FunnelShell, FunnelTitle, SubmitBar } from "@/components/consumer/funnel-shell";
import { Choice, QuestionInput } from "@/components/consumer/question";
import { Button, buttonVariants } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Checkbox, Field, Input, Textarea } from "@/components/ui/field";
import { formatDay } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { answerError, approvalText, type AnswerValue, type Frequency, type Question, type Quote } from "@/lib/domain/services";
import { cn } from "@/lib/utils";
import { book, datesFor, priceNow } from "./actions";

export type SavedHome = { id: string; label: string | null; address_line1: string; town: string | null };
type Service = { id: string; slug: string; name: string; bookingType: string; unit: string | null; included: number; frequencies: Frequency[]; questions: Question[] };
type Draft = {
  answers: Record<string, AnswerValue>; frequencyId: string | null; date: string | null; operatorId: string | null; homeId: string | null;
  line1: string; line2: string; town: string; instructions: string; phone: string;
};
const STEPS = ["job", "when", "home", "review"] as const;
type Step = (typeof STEPS)[number];
const DAY = 86400_000;
type Saved = { d: Draft; resume?: boolean };

/** Answers kept in this browser for a day. Storage can be blocked, and booking works without it. */
function store(key: string, value: Saved | null) {
  try { if (value) localStorage.setItem(key, JSON.stringify({ ...value, at: Date.now() })); else localStorage.removeItem(key); } catch { /* fine without it */ }
}
function load(key: string): Saved | null {
  try { const s = JSON.parse(localStorage.getItem(key) ?? "null") as (Saved & { at: number }) | null; return s && Date.now() - s.at < DAY ? s : null; } catch { return null; }
}

export function BookingWizard({ service, postcode, signedIn, hasPhone, homes }: { service: Service; postcode: string; signedIn: boolean; hasPhone: boolean; homes: SavedHome[] }) {
  const key = `rota-draft:${service.slug}:${postcode}`;
  const priced = service.questions.filter((q) => q.kind !== "photo"), photos = service.questions.filter((q) => q.kind === "photo");
  const [d, setD] = useState<Draft>(() => ({
    answers: Object.fromEntries(service.questions.filter((q) => q.kind === "number").map((q) => [q.key, Math.max(q.min_value ?? 1, q.price_role === "quantity" ? service.included : 0)])),
    frequencyId: service.bookingType === "recurring" ? service.frequencies[0]?.id ?? null : null, date: null, operatorId: null, homeId: homes[0]?.id ?? null,
    line1: "", line2: "", town: "", instructions: "", phone: "",
  }));
  const [step, setStep] = useState<Step>("job");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [dates, setDates] = useState<string[] | null>(null);
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [pending, start] = useTransition();
  const top = useRef<HTMLDivElement>(null);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));

  const save = (resume = false) => store(key, { d, resume });

  const frequency = service.frequencies.find((f) => f.id === d.frequencyId) ?? null;
  const option = quote ? quote.source === "partner" ? quote.options.find((o) => o.operator_id === d.operatorId) ?? null : quote.options[0] ?? null : null;
  const home = homes.find((h) => h.id === d.homeId) ?? null;

  async function reprice(x: Draft = d) {
    const answers = Object.fromEntries(Object.entries(x.answers).filter(([k]) => priced.some((q) => q.key === k)));
    const r = await priceNow({ slug: service.slug, postcode, answers, frequencyId: x.frequencyId, date: x.date });
    setProblem(r.error ?? null); setQuote(r.quote ?? null);
    return r.quote ?? null;
  }

  // Keep the answers on this device while the customer creates an account and confirms their email, which can open a new tab.
  useEffect(() => {
    const saved = load(key);
    if (saved) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is only readable after hydration
      setD((x) => ({ ...x, ...saved.d, homeId: homes.some((h) => h.id === saved.d.homeId) ? saved.d.homeId : homes[0]?.id ?? null }));
      if (saved.resume && signedIn) void reprice(saved.d).then((q) => { if (q) setStep("home"); });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per service and postcode
  }, [key]);
  const go = (s: Step) => { setStep(s); setProblem(null); requestAnimationFrame(() => { window.scrollTo({ top: 0 }); top.current?.focus(); }); };
  function check(qs: Question[]) {
    const e = Object.fromEntries(qs.map((q) => [q.key, answerError(q, d.answers[q.key])]));
    setErrors(e);
    const first = qs.find((q) => e[q.key]);
    if (first) document.getElementById(`wrap-${first.key}`)?.scrollIntoView({ block: "center" });
    return !first;
  }

  const toWhen = () => { if (!check(priced)) return; start(async () => {
    const x = { ...d, date: null, operatorId: null };
    const q = await reprice(x);
    if (!q) return;
    if (!q.options.length) { setProblem("No partner is free for this right now. Try a different frequency, or check back soon."); return; }
    const only = q.source === "partner" && q.options.length === 1 ? q.options[0]!.operator_id : null;
    setD({ ...x, operatorId: only });
    setDates(await datesFor({ slug: service.slug, postcode, recurring: Boolean(x.frequencyId), operatorId: only }));
    go("when");
  }); };
  const pickPartner = (id: string) => { set({ operatorId: id, date: null }); setDates(null); start(async () => setDates(await datesFor({ slug: service.slug, postcode, recurring: Boolean(d.frequencyId), operatorId: id }))); };
  const toHome = () => { if (!option) return setProblem("Choose a partner."); if (!d.date) return setProblem("Choose a date."); save(!signedIn); go("home"); };
  const toReview = () => {
    if (!check(photos)) return;
    if (!home && d.line1.trim().length < 3) return setProblem("Enter the first line of your address.");
    if (!home && d.town.trim().length < 2) return setProblem("Enter your town.");
    if (!hasPhone && !/^(\+44|0)7\d{9}$/.test(d.phone.replace(/[\s()-]/g, ""))) return setProblem("Enter a UK mobile number, like 07700 900123.");
    save(); start(async () => { if (await reprice()) go("review"); });
  };
  const approval = option && d.date ? approvalText({ service: service.name, partner: option.name ?? null, date: formatDay(d.date), pricePence: Number(option.price_pence), frequency: frequency?.label ?? null }) : "";
  const confirm = () => { if (!option || !d.date) return go("when"); if (!agreed) return setProblem("Tick the box to approve the price."); store(key, null); start(async () => {
    const r = await book({ slug: service.slug, postcode, answers: d.answers, frequencyId: d.frequencyId, date: d.date!, operatorId: quote?.source === "partner" ? d.operatorId : null, expectedPence: Number(option.price_pence), approvalText: approval,
      phone: hasPhone ? undefined : d.phone, propertyId: home?.id ?? null, address: home ? null : { address_line1: d.line1, address_line2: d.line2, town: d.town, instructions: d.instructions } });
    // A successful booking redirects, so reaching this line means it was refused.
    if (r?.error) { save(); setProblem(r.error); if (r.code === "price_changed") { await reprice(); setProblem(r.error); setAgreed(false); } }
  }); };

  const n = STEPS.indexOf(step) + 1;
  const back = step === "job" ? undefined : () => go(STEPS[n - 2]!);
  return (
    <FunnelShell step={n} total={STEPS.length} onBack={back} back={`/services/${service.slug}?postcode=${encodeURIComponent(postcode)}`}>
      <div ref={top} tabIndex={-1} className="outline-none focus-visible:shadow-none">
        <FunnelTitle sub={`${service.name} at ${postcode}`}>{{ job: "About the job", when: quote?.source === "partner" ? "Who and when" : "Pick a date", home: signedIn ? "Where is it?" : "Nearly there", review: "Check and approve" }[step]}</FunnelTitle>
      </div>
      {problem ? <Notice tone="error">{problem}</Notice> : null}

      {step === "job" ? (
        <>
          {service.frequencies.length ? (
            <fieldset><legend className="font-semibold">How often?</legend>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {service.bookingType === "both" ? <Choice name="frequency" checked={!d.frequencyId} onChange={() => set({ frequencyId: null })}>Just once</Choice> : null}
                {service.frequencies.map((f) => <Choice key={f.id} name="frequency" checked={d.frequencyId === f.id} onChange={() => set({ frequencyId: f.id })}>{f.label}</Choice>)}
              </div>
            </fieldset>
          ) : null}
          {priced.map((q) => <div key={q.id} id={`wrap-${q.key}`}><QuestionInput q={q} value={d.answers[q.key]} error={errors[q.key]} onChange={(v) => { setErrors((e) => ({ ...e, [q.key]: null })); setD((x) => ({ ...x, answers: { ...x.answers, [q.key]: v as AnswerValue } })); }} /></div>)}
          <SubmitBar><Button size="lg" className="w-full" disabled={pending} onClick={toWhen}>{pending ? "Working out your price…" : "See your price"}</Button></SubmitBar>
        </>
      ) : null}

      {step === "when" && quote ? (
        <>
          {quote.source === "partner" ? (
            <fieldset><legend className="font-semibold">Choose who to ask</legend>
              <div className="mt-2 grid gap-2">{quote.options.map((o) => (
                <Choice key={o.operator_id} name="partner" checked={d.operatorId === o.operator_id} onChange={() => pickPartner(o.operator_id!)}>
                  <span className="flex items-start justify-between gap-3"><b className="text-lg leading-tight">{o.name}</b><b className="font-display text-xl text-racing">{formatPence(Number(o.price_pence), { compact: true })}</b></span>
                  <span className="mt-1 block text-sm text-muted">{[o.reviews ? `${o.rating} out of 5 from ${o.reviews} ${o.reviews === 1 ? "review" : "reviews"}` : "New to ROTA", o.years ? `${o.years} years' experience` : null].filter(Boolean).join(" · ")}</span>
                  {o.description ? <span className="mt-1 block text-[15px]">{o.description}</span> : null}
                  {o.checks?.length ? <span className="mt-1 block text-sm text-muted">Checked by ROTA: {o.checks.join(", ")}</span> : null}
                </Choice>
              ))}</div>
            </fieldset>
          ) : (
            <div className="rounded-[20px] bg-racing p-5 text-chalk"><p className="font-display text-[44px] font-extrabold leading-none text-zest">{formatPence(Number(quote.options[0]!.price_pence), { compact: true })}</p>
              <p className="mt-2 text-mist">{frequency ? `a visit, ${frequency.label.toLowerCase()}` : "for the whole job"}. We&apos;ll ask suitable local partners, and tell you who accepts.</p></div>
          )}
          {quote.source === "platform" || d.operatorId ? (
            <fieldset aria-busy={pending}><legend className="font-semibold">{frequency ? "First visit" : "Date"}</legend>
              {dates === null ? <p className="mt-2 text-muted">Checking dates…</p> : dates.length ? (
                <div className="mt-2 grid max-h-[336px] grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3">{dates.map((x) => (
                  <label key={x} className={cn("flex min-h-14 cursor-pointer items-center justify-center rounded-[14px] border-2 bg-white px-2 text-center font-semibold has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-zest", d.date === x ? "border-racing bg-mist" : "border-line")}>
                    <input type="radio" name="date" className="sr-only" checked={d.date === x} onChange={() => set({ date: x })} />{formatDay(x)}
                  </label>
                ))}</div>
              ) : <Notice tone="warning" className="mt-2">No free dates in the next six weeks. Try another partner or check back soon.</Notice>}
            </fieldset>
          ) : null}
          <SubmitBar><Button size="lg" className="w-full" disabled={pending || !d.date} onClick={toHome}>Continue</Button></SubmitBar>
        </>
      ) : null}

      {step === "home" ? signedIn ? (
        <>
          {homes.length ? (
            <fieldset><legend className="font-semibold">Your homes at {postcode}</legend><div className="mt-2 grid gap-2">
              {homes.map((h) => <Choice key={h.id} name="home" checked={d.homeId === h.id} onChange={() => set({ homeId: h.id })}><b>{h.label || h.address_line1}</b>{h.label ? <span className="block text-sm text-muted">{h.address_line1}</span> : null}</Choice>)}
              <Choice name="home" checked={!d.homeId} onChange={() => set({ homeId: null })}>Another address</Choice>
            </div></fieldset>
          ) : null}
          {!home ? (
            <div className="flex flex-col gap-4">
              <Field id="line1" label="House number and street"><Input autoComplete="address-line1" value={d.line1} onChange={(e) => set({ line1: e.target.value })} /></Field>
              <Field id="line2" label="Flat or building (optional)"><Input autoComplete="address-line2" value={d.line2} onChange={(e) => set({ line2: e.target.value })} /></Field>
              <Field id="town" label="Town"><Input autoComplete="address-level2" value={d.town} onChange={(e) => set({ town: e.target.value })} /></Field>
              <Field id="access" label="How do we get in? (optional)" hint="Side gate, parking, pets. Shared only with the partner doing the job."><Textarea value={d.instructions} maxLength={1000} onChange={(e) => set({ instructions: e.target.value })} /></Field>
            </div>
          ) : null}
          {!hasPhone ? <Field id="phone" label="Mobile" hint="For reminders about your visits."><Input type="tel" autoComplete="tel" value={d.phone} onChange={(e) => set({ phone: e.target.value })} /></Field> : null}
          {photos.map((q) => <div key={q.id} id={`wrap-${q.key}`}><QuestionInput q={q} value={d.answers[q.key]} error={errors[q.key]} onChange={(v) => { setErrors((e) => ({ ...e, [q.key]: null })); setD((x) => ({ ...x, answers: { ...x.answers, [q.key]: v as AnswerValue } })); }} /></div>)}
          <SubmitBar><Button size="lg" className="w-full" disabled={pending} onClick={toReview}>{pending ? "Checking…" : "Review booking"}</Button></SubmitBar>
        </>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-lg">Create an account or log in to finish. We&apos;ve kept your answers on this device.</p>
          <Link className={buttonVariants({ size: "lg" })} href={`/register?next=${encodeURIComponent(`/services/${service.slug}/book?postcode=${postcode}`)}`}>Create an account</Link>
          <Link className={buttonVariants({ size: "lg", variant: "secondary" })} href={`/login?next=${encodeURIComponent(`/services/${service.slug}/book?postcode=${postcode}`)}`}>I have an account</Link>
        </div>
      ) : null}

      {step === "review" && option && d.date ? (
        <>
          <dl className="divide-y divide-line rounded-[20px] border border-line bg-white px-5">
            {([["Service", service.name], ["Partner", option.name ?? "We'll tell you who accepts"], [frequency ? "First visit" : "Date", formatDay(d.date)], ["How often", frequency?.label ?? "Just once"],
              ["Where", `${home ? home.address_line1 : d.line1}, ${postcode}`], [frequency ? "Price a visit" : "Price", formatPence(Number(option.price_pence))]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-6 py-3.5"><dt className="text-muted">{k}</dt><dd className="text-right font-semibold">{v}</dd></div>)}
          </dl>
          <div className="rounded-[16px] bg-mist p-5 text-[15px]"><p className="font-semibold">What happens next</p>
            <p className="mt-1">{option.name ?? "A local partner"} has to accept first. {frequency ? "Then you set up a Direct Debit, unless you already have one, and each visit is charged after it's completed." : "Then you pay by card, or by Direct Debit after the job if you already have one with us."} Nothing is charged today.</p>
            <p className="mt-2">You have 14 days to change your mind. If you ask for work to be done in that time, you pay for what has been completed. The job is carried out by an independent business, not by ROTA.</p></div>
          <Checkbox id="approve" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} label={approval} />
          <SubmitBar><Button size="lg" className="w-full" disabled={pending} onClick={confirm}>{pending ? "Sending…" : `Request booking for ${formatPence(Number(option.price_pence), { compact: true })}${frequency ? " a visit" : ""}`}</Button></SubmitBar>
        </>
      ) : null}
    </FunnelShell>
  );
}
