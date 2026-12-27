import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Check } from "lucide-react";
import { AvailabilityForm, BusinessForm, CoverageForm, DocumentRow, ServicesEditor, SubmitForm } from "@/components/operator/partner-forms";
import { serviceGroups } from "@/components/operator/service-groups";
import { buttonVariants } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { getSessionUser } from "@/lib/auth/session";
import { formatShortDate } from "@/lib/domain/dates";
import { getRegions } from "@/lib/services/catalogue";
import { getPartnerSetup } from "@/lib/services/partner";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Partner application", robots: { index: false } };
const STEPS = [["business", "Your business"], ["services", "Services and prices"], ["coverage", "Where you work"], ["availability", "When you work"], ["documents", "Documents"], ["review", "Send"]] as const;

export default async function ApplyPage({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  const sp = await searchParams, user = await getSessionUser();
  if (!user) redirect("/register?next=/partners/apply");
  const s = await getPartnerSetup(user.id), op = s.op;
  if (op && op.status !== "applicant") redirect("/operator");
  const gap = (k: string) => s.gaps.some((g) => g === k || g.startsWith(`${k}:`));
  const done: Record<string, boolean> = { business: Boolean(op) && !gap("business") && !gap("company_number"), services: Boolean(op) && !gap("services"), coverage: Boolean(op) && !gap("coverage"), availability: Boolean(op) && !gap("coverage"), documents: Boolean(op) && s.services.length > 0 && !gap("document"), review: Boolean(op?.submitted_at) };
  const step = !op ? "business" : STEPS.find(([k]) => k === sp.step)?.[0] ?? STEPS.find(([k]) => !done[k])?.[0] ?? "review";
  const next = (k: string) => `/partners/apply?step=${k}`;
  return (
    <section className="wrap grid gap-8 pb-20 pt-6 md:pt-10 lg:grid-cols-[260px_1fr] lg:gap-14">
      <div>
        <h1 className="text-[36px] font-extrabold leading-none text-racing">Partner application</h1>
        <nav aria-label="Application steps" className="mt-5"><ol className="relative flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:gap-1">{STEPS.map(([k, l], i) => {
          const inner = <><span aria-hidden className={cn("grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold", done[k] ? "bg-racing text-white" : "border-2 border-line-strong")}>{done[k] ? <Check className="size-4" /> : i + 1}</span>{l}{done[k] ? <span className="sr-only">, done</span> : null}</>;
          const cls = cn("flex min-h-12 shrink-0 items-center gap-3 rounded-full px-3 pr-5 font-semibold", step === k ? "bg-mist text-racing" : "text-ink/80");
          return <li key={k}>{op ? <Link href={next(k)} aria-current={step === k ? "step" : undefined} className={cls}>{inner}</Link> : <span className={cls} aria-current={step === k ? "step" : undefined}>{inner}</span>}</li>;
        })}</ol></nav>
      </div>
      <div className="flex max-w-[760px] flex-col gap-6">
        {op?.review_note ? <Notice tone="warning" title="We need something else before we can approve you.">{op.review_note}</Notice> : null}
        {op?.submitted_at && step !== "review" ? <Notice>Your application was sent on {formatShortDate(op.submitted_at.slice(0, 10))}. You can still update it.</Notice> : null}
        <h2 className="text-[30px] font-extrabold text-racing">{STEPS.find(([k]) => k === step)![1]}</h2>
        {step === "business" ? <BusinessForm b={op ?? { contact_email: user.email }} then="services" /> : null}
        {step === "services" ? <><p>Add each service you want work for. You can change these at any time.</p><ServicesEditor groups={serviceGroups(s)} /><Link href={next("coverage")} className={buttonVariants({ size: "lg", className: "self-start" })}>Continue</Link></> : null}
        {step === "coverage" ? <CoverageForm codes={s.areas} radius={op!.radius_miles} base={op!.home_postcode} suggestions={(await getRegions()).map((r) => ({ name: r.name, districts: r.districts }))} then="availability" /> : null}
        {step === "availability" ? <AvailabilityForm a={{ days: op!.working_days, start: op!.start_time, end: op!.end_time, day: op!.max_jobs_per_day, week: op!.max_jobs_per_week, accepting: op!.accepting_work }} then="documents" /> : null}
        {step === "documents" ? <>{s.services.length ? <p>This list depends on the services you chose. Files are private: only you and ROTA&apos;s reviewers can open them.</p> : <Notice tone="warning">Add your services first, so we can show the right list.</Notice>}<ul className="flex flex-col gap-4">{s.checks.map((c) => <DocumentRow key={c.key} c={c} />)}</ul><Link href={next("review")} className={buttonVariants({ size: "lg", className: "self-start" })}>Continue</Link></> : null}
        {step === "review" ? op!.submitted_at ? (
          <><Notice tone="success" title="Application sent.">We&apos;ll check your documents and email you. You won&apos;t get requests until you&apos;re approved.</Notice><p>Meanwhile, you can <Link className="font-semibold text-racing underline" href="/operator/profile#payouts">set up your payouts</Link>.</p></>
        ) : (
          <><ul className="divide-y divide-line rounded-[16px] border border-line bg-white">{STEPS.slice(0, 5).map(([k, l]) => <li key={k} className="flex min-h-14 items-center justify-between gap-3 px-5 py-3"><span className="font-semibold">{l}</span>{done[k] ? <span className="font-semibold text-success">Done</span> : <Link href={next(k)} className="font-semibold text-error underline">{k === "documents" ? `${s.gaps.filter((g) => g.startsWith("document:")).length || ""} missing` : "Finish this"}</Link>}</li>)}</ul><SubmitForm ready={s.gaps.length === 0} /></>
        ) : null}
      </div>
    </section>
  );
}
