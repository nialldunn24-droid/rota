import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash, PageHead, Panel, Table, btnDanger, btnPrimary, inputCls, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { addDays, formatDay } from "@/lib/domain/dates";
import { firstName, renderTemplate } from "@/lib/domain/templates";
import { buildVars } from "@/lib/services/notifications";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { applyReschedule, toggleRescheduleItem, undoReschedule } from "../../actions";

export const metadata = { title: "Reschedule" };
export const dynamic = "force-dynamic";

const CONFLICT: Record<string, string> = { operator_unavailable: "Operator off", over_capacity: "Over capacity", skip_booked: "Skip booked", already_moved: "Already moved", not_schedulable: "Can't move" };

export default async function BatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireRole("admin", "/admin/reschedule");
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await createClient();
  const { data: b } = await db.from("reschedule_batches").select("*").eq("id", id).maybeSingle();
  if (!b) notFound();
  const [items, templates, settings] = await Promise.all([
    must(db.from("reschedule_batch_items").select("id,job_id,original_date,proposed_date,conflict,include,applied, jobs(customer_id,route_id, properties(address_line1), routes(route_templates(name)))").eq("batch_id", id).order("conflict", { nullsFirst: true })),
    must(db.from("notification_templates").select("key,channel,body").in("key", ["job_rescheduled", "operator_route_changed"]).eq("active", true)),
    must(db.from("platform_settings").select("reschedule_undo_minutes").single()),
  ]);
  type Item = (typeof items)[number] & { jobs: { customer_id: string; route_id: string | null; properties: { address_line1: string } | null; routes: { route_templates: { name: string } | null } | null } | null };
  const rows = items as Item[];
  const names = rows.length ? await must(db.from("profiles").select("id,full_name").in("id", rows.map((r) => r.jobs?.customer_id ?? ""))) : [];
  const nameBy = new Map(names.map((n) => [n.id, n.full_name]));
  const included = rows.filter((r) => r.include);
  const held = rows.filter((r) => r.conflict);
  const customers = new Set(included.map((r) => r.jobs?.customer_id)).size;
  const routesAffected = new Set(rows.map((r) => r.jobs?.route_id).filter(Boolean)).size;
  const operatorsAffected = new Set(included.map((r) => r.jobs?.route_id).filter(Boolean)).size;
  const toDate = addDays(b.affected_date, b.shift_days);
  const sample = included[0];
  const custTpl = templates.find((t) => t.key === "job_rescheduled")?.body ?? "";
  const opTpl = templates.find((t) => t.key === "operator_route_changed")?.body ?? "";
  const defaultCust = b.customer_message ?? "Durham Council has delayed collections in your area, so we're moving your clean to match.";
  const defaultOp = b.operator_message ?? "";
  const preview = (tpl: string, extra: Record<string, unknown>, first: string) => renderTemplate(tpl, buildVars({ from: b.affected_date, to: toDate, ...extra }, { first_name: first }));
  const undoUntil = b.applied_at ? new Date(Date.parse(b.applied_at) + settings.reschedule_undo_minutes * 60_000) : null;
  const canUndo = b.status === "applied" && undoUntil && undoUntil > new Date();
  const step = b.status === "previewed" ? 2 : 4;

  return (
    <>
      <PageHead kicker="Bulk reschedule" title={`Move ${formatDay(b.affected_date)} routes to ${formatDay(toDate)}`} actions={<Link href="/admin/reschedule" className="font-semibold text-racing underline-offset-4 hover:underline">All reschedules</Link>} />
      <ol className="flex flex-wrap gap-2 text-sm font-semibold" aria-label="Steps">
        {["Select jobs", "Review conflicts", "Preview messages", "Confirm"].map((s, i) => (
          <li key={s} className={`flex items-center gap-2 rounded-full px-4 py-2 ${i + 1 <= step ? "bg-racing text-white" : "bg-white text-muted"}`}><span className={`flex size-6 items-center justify-center rounded-full ${i + 1 <= step ? "bg-zest text-racing" : "bg-sand"}`}>{i + 1}</span>{s}</li>
        ))}
      </ol>
      <Flash ok={sp.ok} error={sp.error} />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        {[["Reason", b.reason], ["Affected routes", String(routesAffected)], ["Affected customers", String(customers)], ["Conflicts", String(held.length)], ["Jobs to move", `${included.length} selected${held.length ? `, ${held.length} held back` : ""}`]].map(([k, v]) => (
          <div key={k} className="rounded-[16px] border border-line bg-white p-4"><span className="kicker">{k}</span><p className="mt-1 font-semibold">{v}</p></div>
        ))}
      </div>
      {b.status === "applied" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] border border-success/40 bg-mist p-4">
          <p><strong>Applied {new Date(b.applied_at!).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}.</strong> {canUndo ? `Messages go out at ${undoUntil!.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })} unless you undo.` : "The undo window has passed."}</p>
          {canUndo ? <form action={undoReschedule}><input type="hidden" name="batch" value={id} /><button className={btnDanger}>Undo reschedule</button></form> : null}
        </div>
      ) : b.status !== "previewed" ? <p className="rounded-[12px] bg-sand px-4 py-3">This reschedule was {b.status}.</p> : null}

      <Panel title="2. Review conflicts">
        <Table head={["", "Customer · route", "Original", "Proposed", "Status"]} empty="No jobs on that day for those routes.">
          {rows.map((r) => (
            <tr key={r.id} className={r.conflict ? "bg-[#FFF8EC]" : undefined}>
              <td className={td}>
                {b.status === "previewed" && !r.conflict ? (
                  <form action={toggleRescheduleItem}><input type="hidden" name="item" value={r.id} /><input type="hidden" name="include" value={String(!r.include)} /><input type="hidden" name="back" value={`/admin/reschedule/${id}`} />
                    <button aria-label={r.include ? "Exclude" : "Include"} className={`flex size-7 items-center justify-center rounded-md border-2 ${r.include ? "border-racing bg-racing text-white" : "border-line-strong"}`}>{r.include ? "✓" : ""}</button></form>
                ) : <span aria-hidden className="font-bold text-[#7A4A00]">{r.conflict ? "!" : r.applied ? "✓" : ""}</span>}
              </td>
              <td className={td}>{(nameBy.get(r.jobs?.customer_id ?? "") ?? "").replace(/^(\S)\S*\s+/, "$1. ")} · {r.jobs?.routes?.route_templates?.name ?? "–"}<br /><span className="text-xs text-muted">{r.jobs?.properties?.address_line1}</span></td>
              <td className={td}>{formatDay(r.original_date)}</td><td className={td}>{formatDay(r.proposed_date)}</td>
              <td className={td}>{r.conflict ? <span className="font-semibold text-[#7A4A00]">{CONFLICT[r.conflict] ?? r.conflict}</span> : r.applied ? <StatusChip status="completed" /> : r.include ? "Clear" : "Excluded"}</td>
            </tr>
          ))}
        </Table>
        {held.length ? <p className="mt-3 text-sm text-muted">Conflicts are held back: reassign the route&apos;s operator, raise capacity on <Link className="underline" href="/admin/coverage">Coverage</Link>, or move those jobs one by one from <Link className="underline" href="/admin/jobs">Jobs</Link>.</p> : null}
      </Panel>

      {b.status === "previewed" ? (
        <form action={applyReschedule} className="grid gap-5 xl:grid-cols-2">
          <input type="hidden" name="batch" value={id} />
          <Panel title="3. Preview messages">
            <label className="flex flex-col gap-1 text-sm font-semibold">Customer message (added to the standard text)
              <textarea name="customer_message" defaultValue={defaultCust} maxLength={300} rows={3} className={`${inputCls} py-2`} /></label>
            <p className="mt-3 kicker">Customer SMS · {customers} recipients</p>
            <p className="mt-1 rounded-[12px] bg-mist p-3 text-sm">{sample ? preview(custTpl, { message: defaultCust }, firstName(nameBy.get(sample.jobs?.customer_id ?? "") ?? "")) : "No recipients."}</p>
            <label className="mt-4 flex flex-col gap-1 text-sm font-semibold">Operator note (optional)
              <input name="operator_message" defaultValue={defaultOp} maxLength={200} className={inputCls} /></label>
            <p className="mt-3 kicker">Operator notice · {operatorsAffected} recipients</p>
            <p className="mt-1 rounded-[12px] bg-mist p-3 text-sm">{preview(opTpl, { count: included.length, message: defaultOp }, "")}</p>
            <p className="mt-2 text-xs text-muted">Previews use the first customer&apos;s name. Messages respect each customer&apos;s channel preferences.</p>
          </Panel>
          <Panel title="4. Confirm">
            <p className="text-lg">This changes <strong>{included.length} jobs</strong> and sends <strong>{customers + operatorsAffected} messages</strong>.</p>
            <p className="mt-2 text-muted">You can undo within {settings.reschedule_undo_minutes} minutes. Messages wait until then. Everything is logged to the audit trail.</p>
            <label className="mt-4 flex min-h-11 items-center gap-3 font-semibold"><input type="checkbox" name="confirm" value="yes" required className="size-5 accent-[#0E3B2E]" />I&apos;ve checked the conflicts and messages</label>
            <button className={`${btnPrimary} mt-4`} disabled={!included.length}>Confirm and send messages</button>
          </Panel>
        </form>
      ) : null}
    </>
  );
}
