import Image from "next/image";
import Link from "next/link";
import { StatusChip } from "@/components/ui/chip";
import { formatDay } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import type { PlanCard } from "@/lib/services/bookings";

export function PlanCards({ plans }: { plans: PlanCard[] }) {
  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {plans.map((p) => (
        <li key={p.id} className="overflow-hidden rounded-[20px] border border-line bg-white">
          <div className="flex gap-4 p-4 md:p-5">
            <div className="relative size-20 shrink-0 overflow-hidden rounded-[14px] bg-mist"><Image src={p.image ?? "/services/house.svg"} alt="" fill unoptimized sizes="80px" className="object-cover" /></div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="text-xl font-extrabold leading-tight text-racing">{p.name}</h3><StatusChip status={p.status} /></div>
              <p className="mt-1 text-[15px] text-muted">{p.provider ?? "Partner to be confirmed"}</p>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line p-4 text-[15px] md:p-5">
            <div><dt className="text-sm text-muted">Next visit</dt><dd className="font-semibold">{p.status === "paused" && p.pausedUntil ? `Paused to ${formatDay(p.pausedUntil)}` : p.next ? formatDay(p.next) : "Not booked yet"}</dd></div>
            <div><dt className="text-sm text-muted">Price</dt><dd className="font-semibold">{formatPence(p.priceLabel.pence)} {p.priceLabel.per}</dd></div>
            <div><dt className="text-sm text-muted">How often</dt><dd className="font-semibold">{p.frequency}</dd></div>
            <div><dt className="text-sm text-muted">Where</dt><dd className="truncate font-semibold">{p.address}</dd></div>
          </dl>
          <Link href={p.href} className="flex min-h-12 items-center justify-center border-t border-line font-semibold text-racing hover:bg-mist">Manage<span className="sr-only"> {p.name}</span></Link>
        </li>
      ))}
    </ul>
  );
}
