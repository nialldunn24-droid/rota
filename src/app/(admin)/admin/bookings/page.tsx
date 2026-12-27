import Link from "next/link";
import { PageHead, Panel, Table, Tabs, btnSecondary, inputCls, td } from "@/components/admin/ui";
import { StageChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { formatDay } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { bookingStage } from "@/lib/domain/services";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";

export const metadata = { title: "Bookings" };
export const dynamic = "force-dynamic";
const TABS = [["all", "All"], ["unmatched", "Needs a partner"], ["open", "Waiting for partners"], ["accepted", "Accepted"], ["cancelled", "Cancelled"], ["unfilled", "Not filled"]] as const;

export default async function AdminBookings({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  await requireRole("admin", "/admin/bookings");
  const sp = await searchParams, tab = TABS.find(([k]) => k === sp.status)?.[0] ?? "all", q = (sp.q ?? "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20);
  let query = (await createClient()).from("booking_requests").select("id,reference,status,kind,requested_date,price_pence,created_at,partner_snapshot, service_products(name), customer_profiles(profiles(full_name)), properties(postcode), service_orders(status), subscriptions(status)").order("created_at", { ascending: false }).limit(200);
  if (tab !== "all") query = query.eq("status", tab);
  if (q) query = query.ilike("reference", `%${q}%`);
  const rows = await must(query);
  type R = { service_products: { name: string }; customer_profiles: { profiles: { full_name: string } } | null; properties: { postcode: string }; service_orders: unknown; subscriptions: unknown; partner_snapshot: { business_name?: string } | null };
  const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as { status: string } | null;
  return (
    <>
      <PageHead title="Bookings" actions={<form className="flex gap-2" role="search"><label className="sr-only" htmlFor="q">Reference</label><input id="q" name="q" defaultValue={q} placeholder="Reference" className={`${inputCls} w-40`} /><button className={btnSecondary}>Find</button></form>} />
      <Tabs items={TABS.map(([k, l]) => ({ href: `/admin/bookings?status=${k}`, label: l, active: tab === k }))} />
      <Panel><Table head={["Reference", "Service", "Customer", "Where", "Date", "Price", "Partner", "Status"]} empty="No bookings here.">
        {rows.map((b) => { const r = b as unknown as R; return <tr key={b.id}><td className={td}><Link className="font-semibold text-racing hover:underline" href={`/admin/bookings/${b.id}`}>{b.reference}</Link></td><td className={td}>{r.service_products.name}{b.kind === "recurring" ? <span className="text-muted"> regular</span> : null}</td><td className={td}>{r.customer_profiles?.profiles.full_name}</td><td className={td}>{r.properties.postcode}</td><td className={td}>{formatDay(b.requested_date)}</td><td className={td}>{formatPence(Number(b.price_pence))}</td><td className={td}>{r.partner_snapshot?.business_name ?? "–"}</td><td className={td}><StageChip stage={bookingStage({ status: b.status, order: one(r.service_orders)?.status, plan: one(r.subscriptions)?.status })} /></td></tr>; })}
      </Table></Panel>
      <p className="text-sm text-muted">Bin round subscriptions are under <Link className="underline" href="/admin/subscriptions">Subscriptions</Link>.</p>
    </>
  );
}
