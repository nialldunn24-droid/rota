import { notFound } from "next/navigation";
import { OpBar } from "@/components/operator/bar";
import { JobFlow } from "@/components/operator/job-flow";
import { SyncBar } from "@/components/operator/shell";
import { directionsUrl } from "@/lib/operator/directions";
import { requireRole } from "@/lib/auth/session";
import { formatDay, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { getJobForOperator, getRoutesOn } from "@/lib/services/operator";

export const metadata = { title: "Job" };
export const dynamic = "force-dynamic";

const label = "text-sm font-semibold uppercase tracking-wide text-[#C9D8CF]";

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const user = await requireRole("operator", `/operator/jobs/${id}`);
  const job = await getJobForOperator(user.id, id);
  if (!job) notFound();
  const today = ukToday();
  const sameDay = (await getRoutesOn(user.id, job.serviceDate)).flatMap((r) => r.stops);
  const idx = sameDay.findIndex((s) => s.jobId === id);
  const next = sameDay.slice(idx + 1).find((s) => s.status === "scheduled" || s.status === "in_progress") ?? null;
  return (
    <>
      <OpBar back={{ href: job.serviceDate === today ? "/operator/routes" : `/operator/routes?date=${job.serviceDate}`, label: "Route" }}
        right={job.routeTotal ? <span className="text-[15px] text-[#C9D8CF]">Job {job.position} of {job.routeTotal}</span> : null} />
      <SyncBar />
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          {job.productName ? <p className="mb-1 inline-block rounded-lg bg-zest px-2 py-1 text-sm font-bold text-racing-dark">{job.productName}</p> : null}
          <h1 className="font-display text-[34px] font-extrabold leading-[1.05]">{job.address}</h1>
          <p className="mt-1 text-[19px]">{job.town} {job.postcode}</p>
          <a href={directionsUrl(job)} target="_blank" rel="noopener" className="mt-3 inline-flex min-h-14 items-center rounded-[16px] border-2 border-op-line px-4 text-lg font-bold">Directions</a>
        </div>
        {job.instructions || job.gateCode || job.hazards ? (
          <div className="rounded-[20px] bg-racing p-4">
            <p className={label}>Customer notes</p>
            {job.instructions ? <p className="mt-1 text-[19px] leading-snug">{job.instructions}</p> : null}
            {job.gateCode ? <p className="mt-2 text-[19px]">Gate code: <strong className="font-display text-2xl tracking-widest">{job.gateCode}</strong></p> : null}
            {job.hazards ? <p className="mt-2 rounded-lg bg-[#3d3a12] px-3 py-2 text-lg font-semibold text-zest">⚠ {job.hazards}</p> : null}
          </div>
        ) : null}
        <div className="flex justify-between rounded-[20px] bg-racing p-4">
          <div><p className={label}>{job.binCount ? "Bins" : "Service"}</p><p className="font-display text-[32px] font-extrabold">{job.binCount || job.productName}</p></div>
          <div className="text-right"><p className={label}>You earn</p><p className="font-display text-[32px] font-extrabold text-zest">{formatPence(job.earnPence)}</p></div>
        </div>
        {job.last ? (
          <div className="rounded-[20px] bg-racing p-4">
            <p className={label}>Last visit</p>
            <p className="mt-1 text-lg">{formatDay(job.last.service_date)} · {job.last.status === "completed" ? "No issues" : `Couldn't access${job.last.failure_reason ? `: ${job.last.failure_reason}` : ""}`}</p>
          </div>
        ) : null}
      </div>
      <JobFlow jobId={id} address={job.address} earnPence={job.earnPence} binCount={job.binCount} isBinClean={job.jobType === "subscription_clean"}
        lat={job.lat} lng={job.lng} status={job.status} due={job.serviceDate <= today} dueLabel={formatDay(job.serviceDate)} nextJobId={next?.jobId ?? null} />
    </>
  );
}
