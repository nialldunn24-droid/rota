import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash, PageHead, Panel, Tick, areaCls, btnPrimary, inputCls, lab } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { formatShortDate, formatTime } from "@/lib/domain/dates";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { uuidSchema } from "@/lib/validation/schemas";
import { updateTicket } from "../../market-actions";

export const metadata = { title: "Case" };
export const dynamic = "force-dynamic";
export default async function AdminTicket({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  await requireRole("admin", "/admin/tickets");
  if (!uuidSchema.safeParse(id).success) notFound();
  const db = await createClient();
  const [t, messages] = await Promise.all([must(db.from("support_tickets").select("*, profiles!support_tickets_opened_by_fkey(full_name,email,phone)").eq("id", id).maybeSingle()), must(db.from("support_ticket_messages").select("*").eq("ticket_id", id).order("created_at"))]);
  if (!t) notFound();
  const who = t.profiles as unknown as { full_name: string; email: string; phone: string | null };
  return (
    <><PageHead kicker={<Link className="underline" href="/admin/tickets">Cases</Link>} title={`${t.reference}, ${t.kind.replace(/_/g, " ")}`} actions={<StatusChip status={t.status} />} /><Flash ok={sp.ok} error={sp.error} />
      <div className="grid items-start gap-5 xl:grid-cols-[1.5fr_1fr]">
        <Panel>{[{ id: "0", from_staff: false, internal: false, body: t.body, created_at: t.created_at }, ...messages].map((m) => <div key={m.id} className={`border-b border-line py-3 last:border-0 ${m.internal ? "-mx-2 rounded-[10px] bg-[#FFF3DC] px-2" : ""}`}><p className="text-sm text-muted">{m.from_staff ? "ROTA" : who.full_name}{m.internal ? ", staff note" : ""}, {formatShortDate(m.created_at.slice(0, 10))} {formatTime(m.created_at)}</p><p className="mt-1 whitespace-pre-line break-words">{m.body}</p></div>)}</Panel>
        <div className="flex flex-col gap-5">
          <Panel title="Reply"><form action={updateTicket} className="flex flex-col gap-3"><input type="hidden" name="ticket" value={id} /><label className={lab}>Message<textarea name="message" maxLength={4000} className={areaCls} /></label><label className={lab}>Status<select name="status" defaultValue={t.status === "open" ? "in_progress" : t.status} className={inputCls}><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved (message becomes the outcome)</option></select></label><Tick name="internal" label="Staff note, don't send" /><button className={`${btnPrimary} self-start`}>Update case</button></form></Panel>
          <Panel title="Details"><p className="text-[15px]">{who.full_name} ({t.opened_as}), {who.email}{who.phone ? `, ${who.phone}` : ""}</p>{t.request_id ? <Link className="mt-2 inline-block font-semibold underline" href={`/admin/bookings/${t.request_id}`}>Open booking</Link> : null}{t.customer_id ? <Link className="ml-4 inline-block font-semibold underline" href={`/admin/customers/${t.customer_id}`}>Customer</Link> : null}{t.operator_id ? <Link className="ml-4 inline-block font-semibold underline" href={`/admin/operators/${t.operator_id}`}>Partner</Link> : null}<p className="mt-3 text-sm text-muted">The partner&apos;s pay for a disputed visit isn&apos;t released while the case is open.</p></Panel>
        </div>
      </div></>
  );
}
