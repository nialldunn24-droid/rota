import Link from "next/link";
import { StatusChip } from "@/components/ui/chip";
import { formatDay } from "@/lib/domain/dates";
import type { Partner, Visit } from "@/lib/services/bookings";

export const visitHref = (v: Visit) => (v.request_id ? `/account/bookings/${v.request_id}` : v.subscription_id ? `/account/subscription?sub=${v.subscription_id}` : "/account/services");

/** One line per visit, across every service. */
export function VisitRows({ visits, partners, empty }: { visits: Visit[]; partners: Map<string, Partner>; empty: React.ReactNode }) {
  if (!visits.length) return <>{empty}</>;
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-[16px] border border-line bg-white">
      {visits.map((v) => {
        const [day, date, month] = formatDay(v.service_date).split(" ");
        return (
          <li key={v.id}>
            <Link href={visitHref(v)} className="flex items-center gap-4 px-4 py-3.5 hover:bg-mist md:px-5">
              <span className="w-14 shrink-0 text-center leading-none"><span className="block text-xs font-semibold text-muted">{day}</span><span className="block font-display text-[26px] font-extrabold text-racing">{date}</span><span className="block text-xs font-semibold text-muted">{month}</span></span>
              <span className="min-w-0 flex-1"><b className="block text-[17px] leading-snug text-racing">{v.service}</b><span className="block truncate text-sm text-muted">{[partners.get(v.operator_id ?? "")?.business_name, v.address].filter(Boolean).join(" · ")}</span></span>
              <StatusChip status={v.status} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
