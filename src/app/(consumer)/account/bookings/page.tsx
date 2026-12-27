import Link from "next/link";
import { VisitRows } from "@/components/portal/visits";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/card";
import { StageChip } from "@/components/ui/chip";
import { requireUser } from "@/lib/auth/session";
import { formatDay } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { getBookings, getPartners, getPastVisits, getUpcomingVisits, type Booking } from "@/lib/services/bookings";
import { cn } from "@/lib/utils";

export const metadata = { title: "Bookings" };
const TABS = [["upcoming", "Upcoming"], ["pending", "Pending"], ["completed", "Completed"], ["cancelled", "Cancelled"]] as const;

export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const user = await requireUser("/account/bookings");
  const { show } = await searchParams;
  const tab = TABS.find(([k]) => k === show)?.[0] ?? "upcoming";
  const [bookings, partners, upcoming, past] = await Promise.all([getBookings(user.id), getPartners(), getUpcomingVisits(user.id), getPastVisits(user.id)]);
  const pending = bookings.filter((b) => b.stage === "finding" || b.stage === "action"), cancelled = bookings.filter((b) => b.stage === "cancelled" || b.stage === "unfilled");
  const count: Record<string, number> = { upcoming: upcoming.length, pending: pending.length, completed: 0, cancelled: 0 };
  return (
    <div className="flex max-w-[860px] flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-[36px] font-extrabold text-racing">Bookings</h1><Link href="/services" className={buttonVariants({ size: "sm", className: "min-h-11" })}>Book a service</Link></div>
      <nav aria-label="Show" className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 lg:mx-0 lg:px-0">{TABS.map(([k, l]) => <Link key={k} href={`/account/bookings?show=${k}`} aria-current={tab === k ? "page" : undefined} className={cn("inline-flex min-h-11 shrink-0 items-center rounded-full border px-5 font-semibold", tab === k ? "border-racing bg-racing text-white" : "border-line bg-white")}>{l}{count[k] ? ` (${count[k]})` : ""}</Link>)}</nav>
      {tab === "upcoming" ? <VisitRows visits={upcoming} partners={partners} empty={<EmptyState title="Nothing coming up" action={<Link href="/services" className={buttonVariants()}>Find services</Link>}>{pending.length ? "You have requests waiting under Pending." : "Book a service and it appears here."}</EmptyState>} /> : null}
      {tab === "completed" ? <VisitRows visits={past} partners={partners} empty={<EmptyState title="No visits yet">Completed visits appear here with their photos.</EmptyState>} /> : null}
      {tab === "pending" ? <Requests list={pending} empty="Nothing waiting">Requests waiting for a partner or for payment set-up appear here.</Requests> : null}
      {tab === "cancelled" ? <Requests list={cancelled} empty="Nothing cancelled">Cancelled bookings are kept here for your records.</Requests> : null}
    </div>
  );
}

function Requests({ list, empty, children }: { list: Booking[]; empty: string; children: React.ReactNode }) {
  if (!list.length) return <EmptyState title={empty}>{children}</EmptyState>;
  return (
    <ul className="divide-y divide-line rounded-[16px] border border-line bg-white">{list.map((b) => (
      <li key={b.id}><Link href={`/account/bookings/${b.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-mist"><span><b className="text-racing">{b.service.name}</b><span className="block text-sm text-muted">{formatDay(b.requested_date)} · {b.property.address_line1} · {formatPence(b.price_pence)}{b.kind === "recurring" ? " a visit" : ""}</span></span><StageChip stage={b.stage} /></Link></li>
    ))}</ul>
  );
}
