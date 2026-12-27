import Link from "next/link";
import { redirect } from "next/navigation";
import { OpBar } from "@/components/operator/bar";
import { JobRow, opCard, RequestCard } from "@/components/operator/cards";
import { OnlinePill, SyncBar } from "@/components/operator/shell";
import { TodaySummary } from "@/components/operator/stops";
import { requireRole } from "@/lib/auth/session";
import { formatDay, ukToday } from "@/lib/domain/dates";
import { firstName } from "@/lib/domain/templates";
import { getNextRoute, getRoutesOn } from "@/lib/services/operator";
import { getPartnerJobs, getPartnerPerformance, getPartnerRequests, getPartnerSetup } from "@/lib/services/partner";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Europe/London" }).format(new Date()));
  return h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening";
}

function finishTime(minutesLeft: number) {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(new Date(Date.now() + minutesLeft * 60_000));
}

export default async function OperatorToday() {
  const user = await requireRole("operator", "/operator");
  const { op, checks } = await getPartnerSetup(user.id);
  if (!op || (op.status === "applicant" && !op.submitted_at)) redirect("/partners/apply");
  const today = ukToday();
  const db = await createClient();
  const [{ data: profile }, routes, requests, jobs, perf] = await Promise.all([
    db.from("profiles").select("full_name").eq("id", user.id).single(),
    getRoutesOn(user.id, today), getPartnerRequests(), getPartnerJobs(today, today), getPartnerPerformance(user.id),
  ]);
  const stops = routes.flatMap((r) => r.stops);
  const payable = stops.filter((s) => !["skipped", "cancelled", "failed"].includes(s.status));
  const expected = payable.reduce((s, x) => s + x.earnPence, 0);
  const earned = stops.filter((s) => s.status === "completed").reduce((s, x) => s + x.earnPence, 0);
  const open = stops.filter((s) => s.status === "scheduled" || s.status === "in_progress").length;
  const est = routes.reduce((s, r) => s + (r.estimatedMinutes ?? 0), 0);
  const perStop = stops.length ? (est || stops.length * 12) / stops.length : 12;
  const next = routes.length ? null : await getNextRoute(user.id, today);
  const fresh = requests.filter((r) => r.stage === "new"), visits = jobs.filter((j) => j.request_id && j.status !== "cancelled"), waiting = requests.filter((r) => r.stage === "awaiting_customer").length;
  const attention = checks.filter((c) => ["missing", "rejected", "expired"].includes(c.status));

  return (
    <>
      <OpBar sub={formatDay(today)} title={`${greeting()}, ${firstName(profile?.full_name ?? "")}`} right={<OnlinePill />} />
      <SyncBar />
      <div className="flex flex-col gap-3 p-4">
        {op.status === "applicant" ? <Link href="/partners/apply?step=review" className={`${opCard} text-lg`}><b className="block font-display text-2xl">{op.review_note ? "We need something else" : "Application in review"}</b>{op.review_note ?? "We're checking your documents. You'll get requests once you're approved."}</Link> : null}
        {op.status !== "applicant" && op.status !== "approved" ? <p role="alert" className="rounded-[20px] bg-[#3a1512] p-4 text-lg">Your account is {op.status}. You won&apos;t get new requests. <Link className="font-bold underline" href="/operator/help">Contact ROTA</Link></p> : null}
        {op.status === "approved" && attention.length ? <Link href="/operator/documents" className="rounded-[20px] bg-[#3d3a12] p-4 text-lg text-zest"><b>{attention.length === 1 ? attention[0]!.label : `${attention.length} documents`}</b> {attention.length === 1 ? "needs" : "need"} your attention. You won&apos;t get requests that depend on {attention.length === 1 ? "it" : "them"}.</Link> : null}
        {fresh.length ? <section><h2 className="mb-2 text-lg font-bold">New requests</h2><ul className="flex flex-col gap-2.5">{fresh.slice(0, 3).map((r) => <li key={r.offer_id}><RequestCard r={r} /></li>)}</ul></section> : null}
        {visits.length ? <section><h2 className="mb-2 text-lg font-bold">Today&apos;s visits</h2><ul className="flex flex-col gap-2.5">{visits.map((j) => <li key={j.job_id}><JobRow j={j} today /></li>)}</ul></section> : null}
        {routes.length ? (
          <TodaySummary stops={stops} expectedPence={expected} earnedPence={earned} finish={open ? finishTime(open * perStop) : null} />
        ) : next ? (
          <Link href={`/operator/routes?date=${next.date}`} className={`${opCard} text-lg`}>Next bin round: <strong>{formatDay(next.date)}</strong> · {next.jobs} {next.jobs === 1 ? "job" : "jobs"}</Link>
        ) : null}
        {!routes.length && !visits.length && op.status === "approved" ? <p className="rounded-[20px] bg-racing p-5"><b className="block font-display text-2xl">Nothing booked today.</b><span className="mt-1 block text-lg text-[#C9D8CF]">{waiting ? `${waiting} accepted ${waiting === 1 ? "request is" : "requests are"} waiting for the customer to confirm.` : "We'll email you when a request matches your services and area."}</span></p> : null}
        {op.status === "approved" ? (
          <section className={opCard}><h2 className="font-display text-xl font-extrabold">Last 90 days</h2><dl className="mt-1 text-lg">{[["Visits completed", String(perf.done)], ["Completion rate", perf.completion === null ? "–" : `${perf.completion}%`], ["Requests accepted", perf.acceptance === null ? "–" : `${perf.acceptance}%`], ["Customer rating", perf.rating === null ? "No reviews yet" : `${perf.rating} from ${perf.reviews}`]].map(([k, v]) => <div key={k} className="flex justify-between border-b border-moss py-2.5 last:border-0"><dt>{k}</dt><dd className="font-bold">{v}</dd></div>)}</dl></section>
        ) : null}
      </div>
    </>
  );
}
