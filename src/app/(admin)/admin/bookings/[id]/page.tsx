import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash, PageHead, Panel, Table, areaCls, btnDanger, btnPrimary, btnSecondary, inputCls, lab, td } from "@/components/admin/ui";
import { StageChip, StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { formatDay, formatShortDate, formatTime } from "@/lib/domain/dates";
import { formatPence, splitCommission } from "@/lib/domain/money";
import { bookingStage, every, type StoredAnswer } from "@/lib/domain/services";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { uuidSchema } from "@/lib/validation/schemas";
import { adminCancelBooking, assignBooking, messageBooking } from "../../market-actions";

export const metadata = { title: "Booking" };
export const dynamic = "force-dynamic";
const when = (t: string) => `${formatShortDate(t.slice(0, 10))} ${formatTime(t)}`;

export default async function AdminBooking({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  await requireRole("admin", "/admin/bookings");
  if (!uuidSchema.safeParse(id).success) notFound();
  const db = await createClient();
  const b = await must(db.from("booking_requests").select("*, service_products(id,name), customer_profiles(profiles(id,full_name,email,phone)), properties(address_line1,town,postcode), service_orders(id,status,payment_method), subscriptions(id,status,visit_price_pence,service_interval_days)").eq("id", id).maybeSingle());
  if (!b) notFound();
  const one = <T,>(v: unknown) => (Array.isArray(v) ? v[0] ?? null : v) as T | null;
  const service = b.service_products as unknown as { id: string; name: string }, customer = (b.customer_profiles as unknown as { profiles: { id: string; full_name: string; email: string; phone: string | null } }).profiles, home = b.properties as unknown as { address_line1: string; town: string; postcode: string };
  const order = one<{ id: string; status: string; payment_method: string | null }>(b.service_orders), plan = one<{ id: string; status: string; visit_price_pence: number; service_interval_days: number }>(b.subscriptions);
  const [offers, visits, messages, tickets, payments, candidates] = await Promise.all([
    must(db.from("booking_offers").select("id,status,offered_at,responded_at,expires_at,decline_reason, operator_profiles(user_id,business_name,display_name)").eq("request_id", id).order("offered_at")),
    must(db.from("jobs").select("id,service_date,status,gross_value_pence,commission_bps,hold, operator_earnings(platform_share_pence,operator_share_pence,status)").eq("request_id", id).order("service_date")),
    must(db.from("booking_messages").select("id,sender_role,body,created_at").eq("request_id", id).order("created_at")),
    must(db.from("support_tickets").select("id,reference,kind,status").eq("request_id", id)),
    order || plan ? must(db.from("payment_transactions").select("id,amount_pence,status,created_at,provider,failure_reason").or([order ? `service_order_id.eq.${order.id}` : "", plan ? `subscription_id.eq.${plan.id}` : ""].filter(Boolean).join(",")).order("created_at", { ascending: false })) : Promise.resolve([]),
    ["open", "unmatched", "accepted"].includes(b.status) ? must(db.rpc("admin_booking_candidates", { p_request: id })) as unknown as Promise<{ operator_id: string; name: string; free_on_day: boolean; week_load: number }[]> : Promise.resolve([]),
  ]);
  const stage = bookingStage({ status: b.status, order: order?.status, plan: plan?.status }), price = Number(plan?.visit_price_pence ?? b.price_pence), split = b.commission_bps === null ? null : splitCommission(price, b.commission_bps), closed = ["cancelled", "completed", "unfilled"].includes(stage);
  const partner = b.partner_snapshot as { business_name?: string } | null;
  return (
    <>
      <PageHead kicker={<Link className="underline" href="/admin/bookings">Bookings</Link>} title={`${service.name}, ${b.reference}`} actions={<StageChip stage={stage} />} />
      <Flash ok={sp.ok} error={sp.error} />
      <div className="grid items-start gap-5 xl:grid-cols-3">
        <Panel title="Booking"><div className="space-y-1.5 break-words text-[15px]">
          <div><b>{formatDay(b.requested_date)}</b>, {b.kind === "recurring" ? every(plan?.service_interval_days ?? b.interval_days ?? 0).toLowerCase() : "one-off"}</div>
          <div><Link className="font-semibold underline" href={`/admin/customers/${customer.id}`}>{customer.full_name}</Link>, {customer.email}{customer.phone ? `, ${customer.phone}` : ""}</div><div>{home.address_line1}, {home.town} {home.postcode}</div>
          {(b.answers as unknown as StoredAnswer[]).map((a) => <div key={a.key}><span className="text-muted">{a.label}:</span> {a.display}</div>)}</div></Panel>
        <Panel title="Money"><dl className="divide-y divide-line text-[15px]"><div className="flex justify-between py-2"><dt>Customer pays{b.kind === "recurring" ? " a visit" : ""}</dt><dd>{formatPence(price)}</dd></div>{split ? <><div className="flex justify-between py-2"><dt>ROTA, {b.commission_bps! / 100}%</dt><dd>{formatPence(split.platform)}</dd></div><div className="flex justify-between py-2"><dt>Partner earns</dt><dd>{formatPence(split.operator)}</dd></div></> : <div className="py-2 text-muted">Commission is fixed when a partner accepts.</div>}</dl>
          {payments.map((p) => <p key={p.id} className="mt-2 flex items-center justify-between gap-2 text-sm"><span>{formatPence(Number(p.amount_pence))}, {when(p.created_at)}</span><StatusChip status={p.status} /></p>)}
          <Link className="mt-3 inline-block text-sm font-semibold underline" href="/admin/payments">Refunds are under Finance</Link></Panel>
        <Panel title={partner?.business_name ? `With ${partner.business_name}` : "Partner"}>
          {candidates.length ? <form action={assignBooking} className="flex flex-col gap-3"><input type="hidden" name="request" value={id} /><label className={lab}>{b.status === "accepted" ? "Move to another partner" : "Assign a partner"}<select name="operator" required className={inputCls}><option value="">Choose</option>{candidates.map((c) => <option key={c.operator_id} value={c.operator_id}>{c.name} ({c.free_on_day ? "free that day" : "busy that day"}, {c.week_load} that week)</option>)}</select></label><label className={lab}>Reason<input name="reason" required className={inputCls} /></label><p className="text-sm text-muted">Agree it with them first: assigning accepts the job on their behalf.</p><button className={`${btnPrimary} self-start`}>Assign</button></form>
            : <p className="text-[15px] text-muted">{closed ? "This booking is closed." : "No other approved partner covers this service here."}</p>}
          {!closed ? <form action={adminCancelBooking} className="mt-5 flex flex-wrap items-end gap-2 border-t border-line pt-4"><input type="hidden" name="request" value={id} /><label className={lab}>Reason<input name="reason" required className={inputCls} /></label><button className={btnDanger}>Cancel booking</button></form> : null}
        </Panel>
      </div>
      <Panel title="Offers"><Table head={["Partner", "Sent", "Answered", "Status"]} empty="Not offered to anyone yet.">{offers.map((o) => { const p = o.operator_profiles as unknown as { user_id: string; business_name: string | null; display_name: string }; return <tr key={o.id}><td className={td}><Link className="font-semibold text-racing hover:underline" href={`/admin/operators/${p.user_id}`}>{p.business_name ?? p.display_name}</Link></td><td className={td}>{when(o.offered_at)}</td><td className={td}>{o.responded_at ? when(o.responded_at) : `Until ${when(o.expires_at)}`}</td><td className={td}><StatusChip status={o.status} />{o.decline_reason ? <span className="ml-2 text-sm text-muted">{o.decline_reason}</span> : null}</td></tr>; })}</Table></Panel>
      <Panel title="Visits"><Table head={["Date", "Status", "Value", "ROTA", "Partner", "Earning"]} empty="Visits are created once the booking is confirmed.">{visits.map((v) => { const e = one<{ platform_share_pence: number; operator_share_pence: number; status: string }>(v.operator_earnings); return <tr key={v.id}><td className={td}>{formatDay(v.service_date)}</td><td className={td}><StatusChip status={v.status} />{v.hold ? <span className="ml-2 text-sm text-muted">On hold</span> : null}</td><td className={td}>{formatPence(Number(v.gross_value_pence))}</td><td className={td}>{e ? formatPence(Number(e.platform_share_pence)) : "–"}</td><td className={td}>{e ? formatPence(Number(e.operator_share_pence)) : "–"}</td><td className={td}>{e?.status ?? "–"}</td></tr>; })}</Table></Panel>
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Panel title="Messages">{messages.map((m) => <p key={m.id} className="border-b border-line py-2 text-[15px]"><b className="capitalize">{m.sender_role === "rota" ? "ROTA" : m.sender_role}</b> <span className="text-sm text-muted">{when(m.created_at)}</span><span className="block whitespace-pre-line break-words">{m.body}</span></p>)}
          {b.operator_id ? <form action={messageBooking} className="mt-3 flex flex-col gap-2"><input type="hidden" name="request" value={id} /><label className={lab}>Write to the customer and partner<textarea name="body" required maxLength={2000} className={areaCls} /></label><button className={`${btnSecondary} self-start`}>Send</button></form> : <p className="text-[15px] text-muted">Messages open once a partner accepts.</p>}</Panel>
        <Panel title="Cases">{tickets.length ? tickets.map((t) => <Link key={t.id} href={`/admin/tickets/${t.id}`} className="flex min-h-11 items-center justify-between font-semibold text-racing underline">{t.reference} <StatusChip status={t.status} /></Link>) : <p className="text-[15px] text-muted">No problems reported.</p>}</Panel>
      </div>
    </>
  );
}
