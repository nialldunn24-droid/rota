import Link from "next/link";
import { Flash, Kpi, PageHead, Panel, Table, Tabs, inputCls, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { formatShortDate } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { adminCancelSubscription, adminChangeBins } from "../actions";

export const metadata = { title: "Subscriptions" };
export const dynamic = "force-dynamic";
const STATUSES = ["active", "past_due", "pending_mandate", "paused", "cancelled"] as const;

export default async function SubscriptionsPage({ searchParams }: { searchParams: Promise<{ status?: string; ok?: string; error?: string }> }) {
  await requireRole("admin", "/admin/subscriptions");
  const sp = await searchParams;
  const status = (STATUSES as readonly string[]).includes(sp.status ?? "") ? sp.status! as (typeof STATUSES)[number] : "active";
  const db = await createClient();
  const [subs, counts] = await Promise.all([
    must(db.from("subscriptions").select("id,request_id,status,bin_count,visit_price_pence,monthly_price_pence,billing_day_of_month,activated_at,cancelled_at,cancel_reason,consecutive_payment_failures,customer_id,gocardless_mandate_id, service_products(name), properties(address_line1,postcode)")
      .eq("status", status).order("created_at", { ascending: false }).limit(300)),
    Promise.all(STATUSES.map(async (s) => [s, (await db.from("subscriptions").select("id", { count: "exact", head: true }).eq("status", s)).count ?? 0] as const)),
  ]);
  const names = subs.length ? await must(db.from("profiles").select("id,full_name,email").in("id", subs.map((s) => s.customer_id))) : [];
  const nameBy = new Map(names.map((n) => [n.id, n]));
  const countBy = new Map(counts);
  const mrr = subs.reduce((a, s) => a + Number(s.monthly_price_pence), 0);
  const backTo = `/admin/subscriptions?status=${status}`;
  return (
    <>
      <PageHead title="Subscriptions" />
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Kpi label="Active" value={String(countBy.get("active") ?? 0)} />
        <Kpi label="Past due" value={String(countBy.get("past_due") ?? 0)} tone={countBy.get("past_due") ? "warn" : "muted"} note="A payment has failed" />
        <Kpi label="Waiting for mandate" value={String(countBy.get("pending_mandate") ?? 0)} note="Started checkout, no Direct Debit yet" />
        <Kpi label={`${status.replace("_", " ")} MRR`} value={formatPence(mrr, { compact: true })} />
      </div>
      <Tabs items={STATUSES.map((s) => ({ href: `/admin/subscriptions?status=${s}`, label: `${s.replace("_", " ")} (${countBy.get(s) ?? 0})`, active: s === status }))} />
      <Flash ok={sp.ok} error={sp.error} />
      <Panel>
        <Table head={["Customer", "Address", "Service", "Price", "Billing", "Since", "Status", ""]} empty="No subscriptions.">
          {subs.map((s) => {
            const n = nameBy.get(s.customer_id);
            const p = s.properties as unknown as { address_line1: string; postcode: string } | null;
            return (
              <tr key={s.id}>
                <td className={td}><Link className="font-semibold text-racing hover:underline" href={`/admin/customers/${s.customer_id}`}>{n?.full_name || n?.email}</Link></td>
                <td className={td}>{p?.address_line1}, {p?.postcode}</td>
                <td className={td}>{(s.service_products as unknown as { name: string }).name}{s.request_id ? "" : `, ${s.bin_count} bins`}</td>
                <td className={td}>{s.request_id ? `${formatPence(Number(s.visit_price_pence))} a visit` : `${formatPence(Number(s.monthly_price_pence))} a month`}</td>
                <td className={td}>{s.billing_day_of_month ? `Day ${s.billing_day_of_month}` : "–"}{s.consecutive_payment_failures ? <span className="block text-xs text-error">{s.consecutive_payment_failures} failed</span> : null}</td>
                <td className={td}>{s.activated_at ? formatShortDate(s.activated_at.slice(0, 10)) : "–"}{s.cancelled_at ? <span className="block text-xs text-muted">Cancelled {formatShortDate(s.cancelled_at.slice(0, 10))}{s.cancel_reason ? `: ${s.cancel_reason}` : ""}</span> : null}</td>
                <td className={td}><StatusChip status={s.status} /></td>
                <td className={`${td} min-w-[200px]`}>
                  {s.request_id ? <Link className="text-sm font-semibold underline" href={`/admin/bookings/${s.request_id}`}>Open booking</Link> : s.status !== "cancelled" ? (
                    <details>
                      <summary className="cursor-pointer text-sm font-semibold text-racing">Manage…</summary>
                      <form action={adminChangeBins} className="mt-2 flex items-center gap-1.5">
                        <input type="hidden" name="subscription" value={s.id} /><input type="hidden" name="back" value={backTo} />
                        <input type="number" name="bins" min={1} max={10} defaultValue={s.bin_count} aria-label="Bins" className={`${inputCls} min-h-9 w-16 text-sm`} />
                        <button className="text-sm font-semibold text-racing underline">Change bins</button>
                      </form>
                      <form action={adminCancelSubscription} className="mt-2 flex flex-col gap-1.5">
                        <input type="hidden" name="subscription" value={s.id} /><input type="hidden" name="back" value={backTo} />
                        <input name="reason" required placeholder="Reason (customer asked by phone…)" aria-label="Cancellation reason" className={`${inputCls} min-h-9 text-sm`} />
                        <button className="self-start text-sm font-semibold text-error underline">Cancel subscription</button>
                      </form>
                    </details>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </Table>
      </Panel>
    </>
  );
}
