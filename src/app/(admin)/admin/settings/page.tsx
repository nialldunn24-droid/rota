import { Flash, PageHead, Panel, Table, btnPrimary, btnSecondary, inputCls, td } from "@/components/admin/ui";
import { requireRole } from "@/lib/auth/session";
import { addDays, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { isConfigured, type Integration } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { cn } from "@/lib/utils";
import { saveSettings, setPrice } from "../actions";
import { retryTask } from "./actions";

export const metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

const INTEGRATIONS: [Integration, string][] = [
  ["gocardless", "GoCardless (Direct Debit)"], ["stripe", "Stripe (card one-offs)"], ["stripeConnect", "Stripe Connect (payouts)"],
  ["twilio", "Twilio (SMS)"], ["email", "Email"], ["googleRoutes", "Google Routes"], ["address", "Address lookup"],
];
const NUMBERS: [string, string, string][] = [
  ["skip_cutoff_hours", "Skip cut-off", "hours before a clean"], ["max_skips_per_year", "Skips allowed", "per 12 months"],
  ["booking_lead_days", "Booking lead time", "days before first clean"], ["payment_failures_before_pause", "Failed payments before pause", "in a row"],
  ["one_off_cancel_cutoff_hours", "One-off free cancellation", "hours before"], ["earning_release_days", "Earnings held for", "days after payment"],
  ["reschedule_undo_minutes", "Reschedule undo window", "minutes"],
];
const when = (iso: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(new Date(iso));

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireRole("admin", "/admin/settings");
  const sp = await searchParams;
  const db = await createClient();
  const admin = createAdminClient();
  const [s, products, rules, templates, audit, failed, pending] = await Promise.all([
    must(db.from("platform_settings").select("*").single()),
    must(db.from("service_products").select("id,name,kind").eq("active", true).order("kind").order("name")),
    must(db.from("pricing_rules").select("*").or(`effective_to.is.null,effective_to.gte.${ukToday()}`).order("effective_from")),
    must(db.from("notification_templates").select("id,key,channel,category,subject,body,active").order("category").order("key")),
    must(db.from("audit_logs").select("id,actor_id,action,entity_type,entity_id,reason,created_at").order("created_at", { ascending: false }).limit(25)),
    must(admin.from("background_tasks").select("id,task_type,attempts,max_attempts,last_error,updated_at").eq("status", "failed").order("updated_at", { ascending: false }).limit(20)),
    admin.from("background_tasks").select("id", { count: "exact", head: true }).in("status", ["pending", "running"]).lte("run_at", new Date().toISOString()),
  ]);
  const actorIds = [...new Set(audit.map((a) => a.actor_id).filter((v): v is string => !!v))];
  const actors = actorIds.length ? await must(db.from("profiles").select("id,full_name").in("id", actorIds)) : [];
  const actorName = new Map(actors.map((a) => [a.id, a.full_name]));
  const productName = new Map(products.map((p) => [p.id, p.name]));
  const label = "grid gap-1 text-sm font-medium";

  return (
    <>
      <PageHead kicker="Platform" title="Settings" />
      <Flash ok={sp.ok} error={sp.error} />

      <div className="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
        <Panel title="Business rules">
          <form action={saveSettings} className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={label}>Platform commission (%)<input name="commission_percent" inputMode="decimal" required defaultValue={s.commission_bps / 100} className={inputCls} />
                <span className="text-xs font-normal text-muted">The default. Service and partner rates override it. Applies to bookings accepted from now on.</span></label>
              <label className={label}>Route capacity buffer (%)<input name="capacity_buffer_percent" inputMode="decimal" required defaultValue={s.capacity_buffer_bps / 100} className={inputCls} /></label>
              {NUMBERS.map(([k, l, hint]) => (
                <label key={k} className={label}>{l}<input name={k} type="number" min={0} required defaultValue={(s as unknown as Record<string, number>)[k]} className={inputCls} /><span className="text-xs font-normal text-muted">{hint}</span></label>
              ))}
              <label className={label}>Support email<input name="support_email" type="email" required defaultValue={s.support_email} className={inputCls} /></label>
              <label className={label}>Support phone<input name="support_phone" defaultValue={s.support_phone} className={inputCls} /></label>
            </div>
            <p className="text-sm text-muted">Clean interval: every {s.service_interval_days} days (fixed: the route engine depends on it).</p>
            <label className={label}>Reason for the change (kept in the audit log)<input name="reason" maxLength={200} className={inputCls} /></label>
            <div><button className={btnPrimary}>Save settings</button></div>
          </form>
        </Panel>

        <div className="grid content-start gap-5">
          <Panel title="Integrations">
            <ul className="divide-y divide-line text-sm">
              {INTEGRATIONS.map(([k, l]) => {
                const ok = isConfigured(k);
                return <li key={k} className="flex items-center justify-between py-2.5"><span>{l}</span><span className={cn("font-semibold", ok ? "text-success" : "text-[#7A4A00]")}>{ok ? "Configured" : "Credentials missing"}</span></li>;
              })}
            </ul>
            <p className="mt-2 text-xs text-muted">Keys are set as server environment variables and are never shown here.</p>
          </Panel>
          <Panel title="Background tasks">
            <div id="tasks" className="scroll-mt-6" />
            <p className="text-sm">{pending.count ?? 0} due now · {failed.length} failed</p>
            {failed.length ? (
              <ul className="mt-3 divide-y divide-line text-sm">
                {failed.map((t) => (
                  <li key={t.id} className="flex items-start justify-between gap-3 py-2.5">
                    <span><span className="font-semibold">{t.task_type.replace(/_/g, " ")}</span> · {t.attempts >= t.max_attempts ? "gave up" : "will retry"} after {t.attempts} attempt{t.attempts === 1 ? "" : "s"} · {when(t.updated_at)}<span className="block break-all text-xs text-error">{t.last_error?.slice(0, 200)}</span></span>
                    <form action={retryTask}><input type="hidden" name="task" value={t.id} /><button className={btnSecondary}>Retry</button></form>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-sm text-success">No failed tasks.</p>}
          </Panel>
        </div>
      </div>

      <Panel title="Prices">
        <p className="-mt-2 mb-3 text-sm text-muted">New prices start on a future date and never change existing subscriptions. Area-specific prices are set per postcode sector in the database.</p>
        <Table head={["Product", "From bins", "Monthly", "Extra bin", "One-off", "From", "Until"]} empty="No prices set.">
          {rules.map((r) => (
            <tr key={r.id}>
              <td className={td}>{productName.get(r.product_id) ?? "Inactive product"}</td>
              <td className={td}>{r.min_bins ?? "–"}</td>
              <td className={td}>{r.monthly_price_pence != null ? formatPence(r.monthly_price_pence) : "–"}</td>
              <td className={td}>{r.monthly_price_pence != null ? formatPence(r.extra_bin_pence) : "–"}</td>
              <td className={td}>{r.one_off_price_pence != null ? formatPence(r.one_off_price_pence) : "–"}</td>
              <td className={td}>{r.effective_from}</td>
              <td className={td}>{r.effective_to ?? "Open"}</td>
            </tr>
          ))}
        </Table>
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <form action={setPrice} className="grid gap-3 rounded-[12px] border border-line p-4">
            <h3 className="font-semibold text-racing">New plan price</h3>
            <input type="hidden" name="kind" value="subscription" />
            <label className={label}>Product<select name="product" className={inputCls}>{products.filter((p) => p.kind === "recurring").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className={label}>From bins<input name="min_bins" type="number" min={1} required defaultValue={1} className={`${inputCls} w-full min-w-0`} /></label>
              <label className={label}>Monthly (£)<input name="monthly" inputMode="decimal" required className={`${inputCls} w-full min-w-0`} /></label>
              <label className={label}>Extra bin (£)<input name="extra_bin" inputMode="decimal" className={`${inputCls} w-full min-w-0`} /></label>
            </div>
            <label className={label}>Starts<input name="effective_from" type="date" required min={addDays(ukToday(), 1)} className={inputCls} /></label>
            <div><button className={btnSecondary}>Schedule price</button></div>
          </form>
          <form action={setPrice} className="grid content-start gap-3 rounded-[12px] border border-line p-4">
            <h3 className="font-semibold text-racing">New one-off price</h3>
            <input type="hidden" name="kind" value="one_off" />
            <label className={label}>Product<select name="product" className={inputCls}>{products.filter((p) => p.kind === "one_off").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label className={label}>Price (£)<input name="one_off" inputMode="decimal" required className={inputCls} /></label>
            <label className={label}>Starts<input name="effective_from" type="date" required min={addDays(ukToday(), 1)} className={inputCls} /></label>
            <div><button className={btnSecondary}>Schedule price</button></div>
          </form>
        </div>
      </Panel>

      <Panel title="Message templates">
        <p className="-mt-2 mb-3 text-sm text-muted">Service messages go to every customer who has not switched the channel off. Marketing messages only go to customers who opted in, and always carry an opt-out.</p>
        <Table head={["Template", "Channel", "Type", "Message"]}>
          {templates.map((t) => (
            <tr key={t.id} className={t.active ? "" : "opacity-60"}>
              <td className={cn(td, "font-mono text-[13px]")}>{t.key}</td>
              <td className={td}>{t.channel === "sms" ? "SMS" : t.channel === "email" ? "Email" : "WhatsApp"}</td>
              <td className={td}>{t.category === "marketing" ? "Marketing" : "Service"}</td>
              <td className={cn(td, "max-w-[520px] text-[13px]")}>{t.subject ? <strong className="block">{t.subject}</strong> : null}<span className="line-clamp-2 whitespace-pre-line text-muted">{t.body}</span></td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel title="Recent admin activity">
        <Table head={["When", "Who", "Action", "Record", "Reason"]} empty="No activity yet.">
          {audit.map((a) => (
            <tr key={a.id}>
              <td className={td}>{when(a.created_at)}</td>
              <td className={td}>{a.actor_id ? actorName.get(a.actor_id) || "Staff" : "System"}</td>
              <td className={cn(td, "font-mono text-[13px]")}>{a.action}</td>
              <td className={td}>{a.entity_type}{a.entity_id ? <span className="block text-xs text-muted">{a.entity_id.slice(0, 18)}</span> : null}</td>
              <td className={td}>{a.reason ?? "–"}</td>
            </tr>
          ))}
        </Table>
      </Panel>
    </>
  );
}
