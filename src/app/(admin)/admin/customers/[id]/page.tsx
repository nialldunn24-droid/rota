import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash, PageHead, Panel, Table, btnPrimary, inputCls, td } from "@/components/admin/ui";
import { StageChip, StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { formatDay, formatShortDate } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { bookingStage } from "@/lib/domain/services";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { addCustomerNote } from "../../actions";

export const metadata = { title: "Customer" };
export const dynamic = "force-dynamic";
const when = (t: string) => new Date(t).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });

export default async function CustomerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireRole("admin", "/admin/customers");
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await createClient();
  const { data: profile } = await db.from("profiles").select("*").eq("id", id).maybeSingle();
  if (!profile) notFound();
  const [requests, tickets, subs, jobs, payments, orders, notes, consent, messages, prefs, support] = await Promise.all([
    must(db.from("booking_requests").select("id,reference,status,kind,requested_date,price_pence,partner_snapshot, service_products(name), service_orders(status), subscriptions(status)").eq("customer_id", id).order("created_at", { ascending: false }).limit(50)),
    must(db.from("support_tickets").select("id,reference,kind,status").eq("opened_by", id).order("created_at", { ascending: false }).limit(20)),
    must(db.from("subscriptions").select("id,request_id,status,bin_count,monthly_price_pence,visit_price_pence,billing_day_of_month,activated_at,cancelled_at,cancel_reason, service_products(name), properties(address_line1,town,postcode, property_access_instructions(instructions,gate_code,hazards))").eq("customer_id", id).order("created_at")),
    must(db.from("jobs").select("id,service_date,status,job_type,bin_count,failure_reason, service_products(name), operator_profiles(display_name)").eq("customer_id", id).order("service_date", { ascending: false }).limit(12)),
    must(db.from("payment_transactions").select("id,provider,amount_pence,status,charge_date,created_at,description,failure_reason").eq("customer_id", id).order("created_at", { ascending: false }).limit(12)),
    must(db.from("service_orders").select("id,status,price_pence,scheduled_date,approval_text,approved_at, service_products(name)").eq("customer_id", id).order("created_at", { ascending: false })),
    must(db.from("customer_notes").select("id,body,created_at, profiles!customer_notes_author_id_fkey(full_name)").eq("customer_id", id).order("created_at", { ascending: false })),
    must(db.from("consent_events").select("channel,granted,source,wording,created_at").eq("profile_id", id).order("created_at", { ascending: false }).limit(20)),
    must(db.from("notification_events").select("template_key,channel,category,status,suppression_reason,created_at").eq("recipient_profile_id", id).order("created_at", { ascending: false }).limit(15)),
    must(db.from("notification_preferences").select("transactional_sms,transactional_email,whatsapp_opt_in,marketing_email,marketing_sms,marketing_consent_at,unsubscribed_at").eq("profile_id", id).maybeSingle()),
    profile.email ? must(db.from("support_requests").select("topic,message,created_at").eq("email", profile.email).order("created_at", { ascending: false }).limit(5)) : Promise.resolve([]),
  ]);
  const flag = (b: boolean | undefined) => (b ? "Yes" : "No");
  return (
    <>
      <PageHead kicker={<Link href="/admin/customers" className="underline">Customers</Link>} title={profile.full_name || profile.email || "Customer"} />
      <Flash ok={sp.ok} error={sp.error} />
      <div className="grid gap-5 xl:grid-cols-3">
        <Panel title="Contact">
          <dl className="space-y-2 text-sm">
            <div><dt className="kicker">Email</dt><dd>{profile.email}</dd></div>
            <div><dt className="kicker">Phone</dt><dd>{profile.phone ?? "–"}</dd></div>
            <div><dt className="kicker">Joined</dt><dd>{formatShortDate(profile.created_at.slice(0, 10))}</dd></div>
            {profile.deleted_at ? <div><dt className="kicker">Closed</dt><dd className="text-error">{formatShortDate(profile.deleted_at.slice(0, 10))}</dd></div> : null}
          </dl>
        </Panel>
        <Panel title="Messages">
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt>Service texts</dt><dd>{flag(prefs?.transactional_sms)}</dd><dt>Service emails</dt><dd>{flag(prefs?.transactional_email)}</dd>
            <dt>WhatsApp</dt><dd>{flag(prefs?.whatsapp_opt_in)}</dd><dt>Offers by email</dt><dd>{flag(prefs?.marketing_email)}</dd><dt>Offers by text</dt><dd>{flag(prefs?.marketing_sms)}</dd>
          </dl>
          {prefs?.unsubscribed_at ? <p className="mt-2 text-xs text-muted">Unsubscribed {when(prefs.unsubscribed_at)}</p> : null}
          <p className="mt-2 text-xs text-muted">Only the customer can change marketing consent (account settings, unsubscribe link or STOP).</p>
        </Panel>
        <Panel title="Notes">
          <form action={addCustomerNote} className="flex flex-col gap-2">
            <input type="hidden" name="customer" value={id} />
            <label className="sr-only" htmlFor="note">New note</label>
            <textarea id="note" name="body" required maxLength={2000} rows={3} placeholder="Called about a missed clean…" className={`${inputCls} py-2`} />
            <button className={`${btnPrimary} self-start`}>Add note</button>
          </form>
          <ul className="mt-3 space-y-2 text-sm">{notes.map((n) => <li key={n.id} className="rounded-[10px] bg-sand/60 p-2.5"><p>{n.body}</p><p className="mt-1 text-xs text-muted">{(n.profiles as unknown as { full_name: string } | null)?.full_name} · {when(n.created_at)}</p></li>)}</ul>
        </Panel>
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[2fr_1fr]">
        <Panel title="Bookings"><Table head={["Reference", "Service", "Date", "Price", "Partner", "Status"]} empty="No bookings.">{requests.map((r) => { const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as { status: string } | null; return <tr key={r.id}><td className={td}><Link className="font-semibold text-racing hover:underline" href={`/admin/bookings/${r.id}`}>{r.reference}</Link></td><td className={td}>{(r.service_products as unknown as { name: string }).name}</td><td className={td}>{formatDay(r.requested_date)}</td><td className={td}>{formatPence(Number(r.price_pence))}</td><td className={td}>{(r.partner_snapshot as { business_name?: string } | null)?.business_name ?? "–"}</td><td className={td}><StageChip stage={bookingStage({ status: r.status, order: one(r.service_orders)?.status, plan: one(r.subscriptions)?.status })} /></td></tr>; })}</Table></Panel>
        <Panel title="Cases">{tickets.length ? tickets.map((t) => <Link key={t.id} href={`/admin/tickets/${t.id}`} className="flex min-h-11 items-center justify-between font-semibold text-racing underline">{t.reference} <StatusChip status={t.status} /></Link>) : <p className="text-muted">None.</p>}</Panel>
      </div>
      <Panel title="Subscriptions">
        <Table head={["Service", "Address", "Price", "Status", "Access notes"]} empty="No subscriptions.">
          {subs.map((s) => {
            const p = s.properties as unknown as { address_line1: string; town: string; postcode: string; property_access_instructions: { instructions: string | null; gate_code: string | null; hazards: string | null } | null } | null;
            return (
              <tr key={s.id}>
                <td className={td}>{(s.service_products as unknown as { name: string }).name}{s.request_id ? "" : `, ${s.bin_count} bins`}</td><td className={td}>{p?.address_line1}, {p?.town} {p?.postcode}</td><td className={td}>{s.request_id ? `${formatPence(Number(s.visit_price_pence))} a visit` : `${formatPence(Number(s.monthly_price_pence))} a month`}</td>
                <td className={td}><StatusChip status={s.status} />{s.cancel_reason ? <span className="block text-xs text-muted">{s.cancel_reason}</span> : null}</td>
                <td className={`${td} text-xs`}>{p?.property_access_instructions?.instructions ?? "–"}{p?.property_access_instructions?.gate_code ? " · gate code on file" : ""}{p?.property_access_instructions?.hazards ? ` · ⚠ ${p.property_access_instructions.hazards}` : ""}</td>
              </tr>
            );
          })}
        </Table>
      </Panel>
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Recent visits" actions={<Link className="text-sm font-semibold text-racing underline" href="/admin/jobs">All visits</Link>}>
          <Table head={["Date", "Service", "Partner", "Status"]} empty="No jobs.">
            {jobs.map((j) => <tr key={j.id}><td className={td}>{formatDay(j.service_date)}</td><td className={td}>{(j.service_products as unknown as { name: string }).name}</td><td className={td}>{(j.operator_profiles as unknown as { display_name: string } | null)?.display_name ?? "–"}</td><td className={td}><StatusChip status={j.status} />{j.failure_reason ? <span className="block text-xs text-error">{j.failure_reason}</span> : null}</td></tr>)}
          </Table>
        </Panel>
        <Panel title="Payments">
          <Table head={["Date", "Description", "Amount", "Status"]} empty="No payments.">
            {payments.map((p) => <tr key={p.id}><td className={td}>{formatShortDate(p.charge_date ?? p.created_at.slice(0, 10))}</td><td className={td}>{p.description ?? p.provider}</td><td className={td}>{formatPence(Number(p.amount_pence))}</td><td className={td}><StatusChip status={p.status} />{p.failure_reason ? <span className="block text-xs text-error">{p.failure_reason}</span> : null}</td></tr>)}
          </Table>
        </Panel>
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="One-off orders">
          <Table head={["Service", "Date", "Price", "Status", "Approval"]} empty="No one-off orders.">
            {orders.map((o) => <tr key={o.id}><td className={td}>{(o.service_products as unknown as { name: string } | null)?.name}</td><td className={td}>{o.scheduled_date ? formatDay(o.scheduled_date) : "–"}</td><td className={td}>{formatPence(Number(o.price_pence))}</td><td className={td}><StatusChip status={o.status} /></td><td className={`${td} text-xs`}>{o.approval_text ? `“${o.approval_text}” ${o.approved_at ? when(o.approved_at) : ""}` : "–"}</td></tr>)}
          </Table>
        </Panel>
        <Panel title="Consent history">
          <Table head={["When", "Channel", "Change", "Source"]} empty="No marketing consent recorded.">
            {consent.map((c, i) => <tr key={i}><td className={td}>{when(c.created_at)}</td><td className={td}>{c.channel}</td><td className={td}>{c.granted ? "Opted in" : "Opted out"}</td><td className={`${td} text-xs`}>{c.source.replace(/_/g, " ")}{c.wording ? <span className="block text-muted">“{c.wording}”</span> : null}</td></tr>)}
          </Table>
        </Panel>
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Messages sent">
          <Table head={["When", "Message", "Channel", "Status"]} empty="No messages yet.">
            {messages.map((m, i) => <tr key={i}><td className={td}>{when(m.created_at)}</td><td className={td}>{m.template_key.replace(/_/g, " ")} <span className="text-xs text-muted">({m.category})</span></td><td className={td}>{m.channel}</td><td className={td}>{m.status}{m.suppression_reason ? <span className="block text-xs text-muted">{m.suppression_reason.replace(/_/g, " ")}</span> : null}</td></tr>)}
          </Table>
        </Panel>
        <Panel title="Support requests">
          {support.length ? <ul className="space-y-2 text-sm">{support.map((s, i) => <li key={i} className="rounded-[10px] border border-line p-2.5"><p className="font-semibold">{s.topic.replace("_", " ")} · {when(s.created_at)}</p><p className="mt-1 whitespace-pre-wrap">{s.message}</p></li>)}</ul> : <p className="text-muted">None.</p>}
        </Panel>
      </div>
    </>
  );
}
