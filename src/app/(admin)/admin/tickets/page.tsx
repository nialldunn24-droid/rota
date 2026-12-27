import Link from "next/link";
import { PageHead, Panel, Table, Tabs, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { formatShortDate } from "@/lib/domain/dates";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";

export const metadata = { title: "Cases" };
export const dynamic = "force-dynamic";
export default async function AdminTickets({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  await requireRole("admin", "/admin/tickets");
  const done = (await searchParams).show === "resolved", q = (await createClient()).from("support_tickets").select("id,reference,kind,opened_as,status,body,created_at, profiles!support_tickets_opened_by_fkey(full_name), service:booking_requests(reference, service_products(name))");
  const rows = await must((done ? q.eq("status", "resolved").order("created_at", { ascending: false }) : q.neq("status", "resolved").order("created_at")).limit(200));
  return (
    <><PageHead title="Cases" /><Tabs items={[{ href: "/admin/tickets", label: "Open", active: !done }, { href: "/admin/tickets?show=resolved", label: "Resolved", active: done }]} />
      <Panel><Table head={["Case", "From", "About", "Booking", "Opened", "Status"]} empty={done ? "Nothing resolved yet." : "No open cases."}>{rows.map((t) => { const s = t.service as unknown as { reference: string; service_products: { name: string } } | null; return <tr key={t.id}><td className={td}><Link className="font-semibold text-racing hover:underline" href={`/admin/tickets/${t.id}`}>{t.reference}</Link><span className="block max-w-72 truncate text-muted">{t.body}</span></td><td className={td}>{(t.profiles as unknown as { full_name: string } | null)?.full_name} <span className="text-muted">({t.opened_as})</span></td><td className={td}>{t.kind.replace(/_/g, " ")}</td><td className={td}>{s ? `${s.service_products.name}, ${s.reference}` : "–"}</td><td className={td}>{formatShortDate(t.created_at.slice(0, 10))}</td><td className={td}><StatusChip status={t.status} /></td></tr>; })}</Table></Panel></>
  );
}
