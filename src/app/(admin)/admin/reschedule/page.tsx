import Link from "next/link";
import { Flash, PageHead, Panel, Table, btnPrimary, inputCls, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { addDays, formatDay, ukToday } from "@/lib/domain/dates";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { previewReschedule } from "../actions";

export const metadata = { title: "Reschedule" };
export const dynamic = "force-dynamic";

export default async function ReschedulePage({ searchParams }: { searchParams: Promise<{ date?: string; shift?: string; reason?: string; error?: string }> }) {
  await requireRole("admin", "/admin/reschedule");
  const sp = await searchParams;
  const db = await createClient();
  const today = ukToday();
  const [templates, batches, upcoming] = await Promise.all([
    must(db.from("route_templates").select("id,name").eq("active", true).order("name")),
    must(db.from("reschedule_batches").select("id,reason,affected_date,shift_days,status,created_at,applied_at, reschedule_batch_items(count)").order("created_at", { ascending: false }).limit(10)),
    must(db.from("routes").select("service_date, route_templates(name)").gte("service_date", today).lte("service_date", addDays(today, 21)).order("service_date")),
  ]);
  const days = [...new Set(upcoming.map((u) => u.service_date))];
  return (
    <>
      <PageHead title="Bulk reschedule" kicker="Council delays, bank holidays, bad weather" />
      <ol className="flex flex-wrap gap-2 text-sm font-semibold" aria-label="Steps">
        {["Select jobs", "Review conflicts", "Preview messages", "Confirm"].map((s, i) => (
          <li key={s} className={`flex items-center gap-2 rounded-full px-4 py-2 ${i === 0 ? "bg-racing text-white" : "bg-white text-muted"}`} aria-current={i === 0 ? "step" : undefined}><span className={`flex size-6 items-center justify-center rounded-full ${i === 0 ? "bg-zest text-racing" : "bg-sand"}`}>{i + 1}</span>{s}</li>
        ))}
      </ol>
      <Flash error={sp.error} />
      <Panel title="1. Select jobs">
        <form action={previewReschedule} className="grid max-w-3xl gap-4 md:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm font-semibold md:col-span-2">Reason (shown in the audit trail)<input name="reason" required defaultValue={sp.reason ?? ""} placeholder="Durham CC collections delayed 48h" className={inputCls} /></label>
          <label className="flex flex-col gap-1 text-sm font-semibold">Affected day
            <input type="date" name="date" required min={today} defaultValue={sp.date ?? days[0] ?? today} className={inputCls} list="route-days" />
            <datalist id="route-days">{days.map((d) => <option key={d} value={d}>{formatDay(d)}</option>)}</datalist>
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">Move by (days)<input type="number" name="shift" required min={-14} max={14} defaultValue={sp.shift ?? 2} className={inputCls} /></label>
          <fieldset className="md:col-span-2">
            <legend className="mb-1 text-sm font-semibold">Routes (leave all unticked for every route that day)</legend>
            <div className="flex flex-wrap gap-3">{templates.map((t) => <label key={t.id} className="flex min-h-11 items-center gap-2 rounded-[12px] border border-line bg-white px-3"><input type="checkbox" name="routes" value={t.id} className="size-5 accent-[#0E3B2E]" />{t.name}</label>)}</div>
          </fieldset>
          <button className={`${btnPrimary} justify-self-start`}>Find jobs and check conflicts</button>
        </form>
        <p className="mt-3 text-sm text-muted">Nothing changes until you confirm in step 4. Previews are kept in the history below.</p>
      </Panel>
      <Panel title="History">
        <Table head={["Created", "Reason", "Day", "Shift", "Jobs", "Status"]} empty="No reschedules yet.">
          {batches.map((b) => (
            <tr key={b.id}>
              <td className={td}><Link className="font-semibold text-racing hover:underline" href={`/admin/reschedule/${b.id}`}>{new Date(b.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}</Link></td>
              <td className={td}>{b.reason}</td><td className={td}>{formatDay(b.affected_date)}</td><td className={td}>{b.shift_days > 0 ? "+" : ""}{b.shift_days} days</td>
              <td className={td}>{(b.reschedule_batch_items as unknown as { count: number }[])[0]?.count ?? 0}</td><td className={td}><StatusChip status={b.status} /></td>
            </tr>
          ))}
        </Table>
      </Panel>
    </>
  );
}
