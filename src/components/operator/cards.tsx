import Link from "next/link";
import { PartnerStageChip, StatusChip } from "@/components/ui/chip";
import { formatDay } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { every } from "@/lib/domain/services";
import type { PartnerJob, PartnerRequest } from "@/lib/services/partner";

export const opCard = "rounded-[20px] bg-racing p-4";
/** Forms sit on a light panel inside the dark app so they share one design with the application. */
export function Panel({ children }: { children: React.ReactNode }) { return <div className="rounded-[20px] bg-chalk p-4 text-ink">{children}</div>; }

export function RequestCard({ r }: { r: PartnerRequest }) {
  return (
    <Link href={`/operator/requests/${r.request_id}`} className="block rounded-[20px] bg-white p-4 text-racing-dark">
      <span className="flex items-start justify-between gap-3"><span className="font-display text-[22px] font-extrabold leading-tight">{r.service}</span><PartnerStageChip stage={r.stage} /></span>
      <span className="mt-1 block text-[17px]">{formatDay(r.requested_date)} · {r.district}{r.town ? `, ${r.town}` : ""}</span>
      <span className="mt-2 flex items-end justify-between gap-3"><span className="text-[15px]">{r.kind === "recurring" && r.interval_days ? every(r.interval_days) : "One-off"}</span><span className="text-right"><span className="font-display text-[26px] font-extrabold leading-none">{formatPence(r.earning_pence)}</span><span className="block text-sm">you earn{r.kind === "recurring" ? " a visit" : ""}</span></span></span>
    </Link>
  );
}

export function JobRow({ j, today }: { j: PartnerJob; today?: boolean }) {
  return (
    <Link href={`/operator/jobs/${j.job_id}`} className="flex min-h-16 items-center justify-between gap-3 rounded-[20px] bg-white p-4 text-racing-dark">
      <span className="min-w-0"><span className="block truncate font-display text-[20px] font-extrabold leading-tight">{j.service}</span><span className="block text-[15px]">{[today ? null : formatDay(j.service_date), j.name, j.district].filter(Boolean).join(" · ")}</span></span>
      <span className="flex flex-col items-end gap-1"><span className="font-bold">{formatPence(j.earning_pence)}</span>{j.status === "scheduled" ? null : <StatusChip status={j.status} />}</span>
    </Link>
  );
}
