import Link from "next/link";
import { OpBar } from "@/components/operator/bar";
import { JobRow } from "@/components/operator/cards";
import { SyncBar } from "@/components/operator/shell";
import { requireRole } from "@/lib/auth/session";
import { addDays, formatDay, ukToday } from "@/lib/domain/dates";
import { getNextRoute, getRoutesOn } from "@/lib/services/operator";
import { getPartnerJobs, type PartnerJob } from "@/lib/services/partner";
import { cn } from "@/lib/utils";

export const metadata = { title: "Jobs" };
export const dynamic = "force-dynamic";

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const user = await requireRole("operator", "/operator/jobs");
  const done = (await searchParams).show === "done", today = ukToday();
  const [jobs, onRoute, nextRoute] = await Promise.all([getPartnerJobs(addDays(today, -60), addDays(today, 90)), getRoutesOn(user.id, today), getNextRoute(user.id, today)]);
  const list = done ? jobs.filter((j) => ["completed", "failed"].includes(j.status)).reverse() : jobs.filter((j) => ["scheduled", "in_progress"].includes(j.status));
  const late = done ? [] : list.filter((j) => j.service_date < today), days = new Map<string, PartnerJob[]>();
  for (const j of done ? list : list.filter((x) => x.service_date >= today)) days.set(j.service_date, [...(days.get(j.service_date) ?? []), j]);
  return (
    <>
      <OpBar title="Jobs" />
      <SyncBar />
      <div className="flex flex-col gap-5 p-4">
        <nav aria-label="Show" className="grid grid-cols-2 gap-2">{([["Upcoming", "/operator/jobs", !done], ["Done", "/operator/jobs?show=done", done]] as const).map(([l, h, on]) => <Link key={l} href={h} aria-current={on ? "page" : undefined} className={cn("flex min-h-14 items-center justify-center rounded-[16px] text-lg font-bold", on ? "bg-zest text-racing-dark" : "border-2 border-op-line")}>{l}</Link>)}</nav>
        {!done && (onRoute.length || nextRoute) ? <Link href={onRoute.length ? "/operator/routes" : `/operator/routes?date=${nextRoute!.date}`} className="flex min-h-16 items-center justify-between rounded-[20px] bg-racing px-4 text-lg font-bold"><span>Bin round</span><span className="text-[#C9D8CF]">{onRoute.length ? "Today" : formatDay(nextRoute!.date)}</span></Link> : null}
        {late.length ? <section><h2 className="mb-2 text-lg font-bold text-[#F2B8B5]">Needs finishing</h2><ul className="flex flex-col gap-2.5">{late.map((j) => <li key={j.job_id}><JobRow j={j} /></li>)}</ul></section> : null}
        {[...days].map(([d, js]) => <section key={d}><h2 className="mb-2 text-lg font-bold">{d === today ? "Today" : formatDay(d)}</h2><ul className="flex flex-col gap-2.5">{js.map((j) => <li key={j.job_id}><JobRow j={j} today /></li>)}</ul></section>)}
        {list.length ? null : <p className="rounded-[20px] bg-racing p-5 text-lg">{done ? "Finished jobs appear here." : "No jobs booked. Accepted requests appear here once the customer confirms."}</p>}
      </div>
    </>
  );
}
