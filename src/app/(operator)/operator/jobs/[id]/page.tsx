import Link from "next/link";
import { notFound } from "next/navigation";
import { OpBar } from "@/components/operator/bar";
import { JobFlow } from "@/components/operator/job-flow";
import { opCard, Panel } from "@/components/operator/cards";
import { PartnerMoveVisit, PartnerReportForm } from "@/components/operator/partner-forms";
import { SyncBar } from "@/components/operator/shell";
import { directionsUrl } from "@/lib/operator/directions";
import { requireRole } from "@/lib/auth/session";
import { addDays, formatDay, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { getPartnerJobs, getPartnerRequests } from "@/lib/services/partner";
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
  const today = ukToday(), request = job.requestId ? (await getPartnerRequests()).find((r) => r.request_id === job.requestId) : null;
  const name = job.requestId ? (await getPartnerJobs(job.serviceDate, job.serviceDate)).find((j) => j.job_id === id)?.name : null;
  const sameDay = (await getRoutesOn(user.id, job.serviceDate)).flatMap((r) => r.stops);
  const idx = sameDay.findIndex((s) => s.jobId === id);
  const next = sameDay.slice(idx + 1).find((s) => s.status === "scheduled" || s.status === "in_progress") ?? null;
  return (
    <>
      <OpBar back={job.requestId ? { href: "/operator/jobs", label: "Jobs" } : { href: job.serviceDate === today ? "/operator/routes" : `/operator/routes?date=${job.serviceDate}`, label: "Route" }}
        right={job.routeTotal ? <span className="text-[15px] text-[#C9D8CF]">Job {job.position} of {job.routeTotal}</span> : null} />
      <SyncBar />
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          {job.productName ? <p className="mb-1 inline-block rounded-lg bg-zest px-2 py-1 text-sm font-bold text-racing-dark">{job.productName}</p> : null}
          <h1 className="font-display text-[34px] font-extrabold leading-[1.05]">{job.address || `${request?.district ?? ""} ${request?.town ?? ""}`}</h1>
          {job.address ? <><p className="mt-1 text-[19px]">{job.town} {job.postcode}</p>{name ? <p className="text-[19px]">Customer: {name}</p> : null}
            <a href={directionsUrl(job)} target="_blank" rel="noopener" className="mt-3 inline-flex min-h-14 items-center rounded-[16px] border-2 border-op-line px-4 text-lg font-bold">Directions</a></>
            : <p className="mt-1 text-lg text-[#C9D8CF]">{job.serviceDate > today ? "The full address and access notes appear here 14 days before the visit." : "The address is hidden a week after the visit, to protect the customer."}</p>}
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
          <div><p className={label}>{job.binCount ? "Bins" : "Service"}</p><p className="font-display text-[26px] font-extrabold leading-tight">{job.binCount || job.productName}</p></div>
          <div className="text-right"><p className={label}>You earn</p><p className="font-display text-[32px] font-extrabold text-zest">{formatPence(job.earnPence)}</p></div>
        </div>
        {request?.answers.length ? <div className={opCard}><p className={label}>The job</p><dl className="mt-1 text-lg">{request.answers.map((a) => <div key={a.key} className="py-1.5"><dt className="text-[15px] text-[#C9D8CF]">{a.label}</dt><dd className="whitespace-pre-line break-words">{a.display}</dd></div>)}</dl></div> : null}
        {job.last ? (
          <div className="rounded-[20px] bg-racing p-4">
            <p className={label}>Last visit</p>
            <p className="mt-1 text-lg">{formatDay(job.last.service_date)} · {job.last.status === "completed" ? "No issues" : `Couldn't access${job.last.failure_reason ? `: ${job.last.failure_reason}` : ""}`}</p>
          </div>
        ) : null}
      </div>
      <JobFlow jobId={id} address={job.address || (job.productName ?? "Job")} earnPence={job.earnPence} binCount={job.binCount} isBinClean={job.jobType === "subscription_clean" && !job.requestId} photoOptional={Boolean(job.requestId) && !job.requiresPhoto}
        lat={job.lat} lng={job.lng} status={job.status} due={job.serviceDate <= today} dueLabel={formatDay(job.serviceDate)} nextJobId={next?.jobId ?? null} />
      {job.requestId ? (
        <div className="flex flex-col gap-3 px-4 pb-4">
          {job.status === "scheduled" && job.serviceDate >= today ? <PartnerMoveVisit job={id} min={addDays(today, 1)} max={addDays(today, 60)} /> : null}
          <Link href={`/operator/requests/${job.requestId}`} className="flex min-h-14 items-center justify-center text-lg font-semibold underline">Message the customer</Link>
          <details className="rounded-[20px] border-2 border-op-line p-4"><summary className="min-h-8 cursor-pointer text-lg font-bold">Report a problem</summary><div className="mt-3"><Panel><PartnerReportForm request={job.requestId} job={id} /></Panel></div></details>
        </div>
      ) : null}
    </>
  );
}
