import Image from "next/image";
import { Check } from "lucide-react";
import { StatusChip } from "@/components/ui/chip";
import { formatDay, formatTime } from "@/lib/domain/dates";
import { addDays } from "@/lib/domain/dates";

export function nextBillingDate(day: number | null, today: string): string | null {
  if (!day) return null;
  let d = today;
  for (let i = 0; i < 40; i++) { if (Number(d.slice(8, 10)) === day) return d; d = addDays(d, 1); }
  return null;
}

export function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return <div className="mb-4 flex items-end justify-between gap-4"><h2 className="text-2xl font-extrabold text-racing">{children}</h2>{action}</div>;
}

export type CleanRow = { id: string; service_date: string; status: string; bin_count: number; operator_id: string | null; completed_at: string | null; failure_reason: string | null; photo?: string | null; service?: string };

export function CleanCard({ c, cleaner }: { c: CleanRow; cleaner?: string }) {
  return (
    <article className="overflow-hidden rounded-[16px] border border-line bg-white">
      <div className="relative aspect-[4/3] bg-sand">
        {c.photo ? <Image src={c.photo} alt={`${c.service ?? "Your bins"} after the visit on ${formatDay(c.service_date)}`} fill unoptimized className="object-cover" sizes="(min-width: 1024px) 280px, 50vw" />
          : <div className="grid h-full place-items-center text-[15px] font-semibold text-muted">{c.status === "completed" ? c.service ? "No photo" : "Scanned, no photo" : c.status === "skipped" ? "Skipped" : "Not done"}</div>}
      </div>
      <div className="flex items-start justify-between gap-2 p-4">
        <div>
          <p className="font-display text-lg font-bold">{formatDay(c.service_date)}</p>
          <p className="text-sm text-muted">
            {c.status === "completed" ? [cleaner, c.completed_at ? formatTime(c.completed_at) : null, c.service ?? `${c.bin_count} ${c.bin_count === 1 ? "bin" : "bins"}`].filter(Boolean).join(" · ")
              : c.status === "skipped" ? "Skipped by you" : c.failure_reason ? `Couldn't access: ${c.failure_reason}` : "Couldn't access"}
          </p>
        </div>
        {c.status === "completed" ? <span className="inline-flex min-h-7 items-center gap-1 rounded-full bg-[#D8EFE0] px-3 text-[13px] font-semibold text-[#14532D]"><Check className="size-4" aria-hidden />Done</span> : <StatusChip status={c.status} />}
      </div>
    </article>
  );
}
