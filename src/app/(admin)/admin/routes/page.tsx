import Link from "next/link";
import { Flash, PageHead, Panel, Table, btnSecondary, inputCls, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { addDays, formatDayLong, formatTime, isISODate, ukToday } from "@/lib/domain/dates";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { moveJob, moveStop, reassignRoute, recalculateRoute } from "../actions";

export const metadata = { title: "Routes" };
export const dynamic = "force-dynamic";

type StopRow = { id: string; position: number; jobs: { id: string; status: string; bin_count: number; job_type: string; completed_at: string | null; failure_reason: string | null;
  customer_id: string; properties: { address_line1: string; postcode: string; lat: number | null; lng: number | null } | null } | null };

const DOT: Record<string, string> = { completed: "#1E7A46", in_progress: "#E4F05A", failed: "#B3261E", scheduled: "#0E3B2E", skipped: "#B9B4A3", cancelled: "#B9B4A3" };

/** Stops plotted by their real coordinates (equirectangular; fine at town scale). */
function StopMap({ stops }: { stops: StopRow[] }) {
  const pts = stops.filter((s) => s.jobs?.properties?.lat != null && s.jobs.properties.lng != null);
  if (pts.length < 1) return <p className="text-muted">No coordinates for these stops.</p>;
  const lats = pts.map((s) => s.jobs!.properties!.lat!), lngs = pts.map((s) => s.jobs!.properties!.lng!);
  const k = Math.cos((((Math.min(...lats) + Math.max(...lats)) / 2) * Math.PI) / 180);
  const minX = Math.min(...lngs) * k, maxX = Math.max(...lngs) * k, minY = Math.min(...lats), maxY = Math.max(...lats);
  const span = Math.max(maxX - minX, maxY - minY, 0.002);
  const W = 520, H = 320, pad = 28;
  const scale = Math.min((W - 2 * pad) / span, (H - 2 * pad) / span);
  const xy = (s: StopRow) => [pad + (s.jobs!.properties!.lng! * k - minX) * scale, H - pad - (s.jobs!.properties!.lat! - minY) * scale] as const;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-[12px] bg-[#EEF2EA]" role="img" aria-label={`Map of ${pts.length} stops`}>
      <polyline points={pts.map((s) => xy(s).join(",")).join(" ")} fill="none" stroke="#2F6B4F" strokeWidth="2" strokeDasharray="5 5" />
      {pts.map((s) => {
        const [x, y] = xy(s); const st = s.jobs!.status;
        return (
          <g key={s.id}>
            <circle cx={x} cy={y} r="13" fill={DOT[st] ?? "#0E3B2E"} stroke="#fff" strokeWidth="2" />
            <text x={x} y={y + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill={st === "in_progress" ? "#0E3B2E" : "#fff"}>{st === "failed" ? "!" : s.position}</text>
          </g>
        );
      })}
    </svg>
  );
}

export default async function RoutesPage({ searchParams }: { searchParams: Promise<{ date?: string; route?: string; ok?: string; error?: string }> }) {
  await requireRole("admin", "/admin/routes");
  const sp = await searchParams;
  const date = sp.date && isISODate(sp.date) ? sp.date : ukToday();
  const db = await createClient();
  const [routes, operators] = await Promise.all([
    must(db.from("routes").select("id,status,operator_id,estimated_duration_minutes,estimated_distance_m, route_templates(name), jobs(status)").eq("service_date", date).order("route_template_id")),
    must(db.from("operator_profiles").select("user_id,display_name").eq("status", "approved").order("display_name")),
  ]);
  const opName = new Map(operators.map((o) => [o.user_id, o.display_name]));
  const selected = routes.find((r) => r.id === sp.route) ?? routes[0];
  const stops = selected ? (await must(db.from("route_stops").select("id,position, jobs(id,status,bin_count,job_type,completed_at,failure_reason,customer_id, properties(address_line1,postcode,lat,lng))")
    .eq("route_id", selected.id).order("position"))) as unknown as StopRow[] : [];
  const names = stops.length ? await must(db.from("profiles").select("id,full_name").in("id", stops.map((s) => s.jobs?.customer_id ?? "").filter(Boolean))) : [];
  const custName = new Map(names.map((n) => [n.id, n.full_name.replace(/^(\S)\S*\s+/, "$1. ")]));
  const backTo = `/admin/routes?date=${date}${selected ? `&route=${selected.id}` : ""}`;
  const name = (r: (typeof routes)[number]) => (r.route_templates as unknown as { name: string } | null)?.name ?? "Route";

  return (
    <>
      <PageHead kicker={formatDayLong(date)} title="Routes" actions={
        <form className="flex items-center gap-2" action="/admin/routes">
          <Link className={btnSecondary} href={`/admin/routes?date=${addDays(date, -1)}`} aria-label="Previous day">←</Link>
          <input type="date" name="date" defaultValue={date} aria-label="Date" className={inputCls} />
          <button className={btnSecondary}>Go</button>
          <Link className={btnSecondary} href={`/admin/routes?date=${addDays(date, 1)}`} aria-label="Next day">→</Link>
        </form>} />
      <Flash ok={sp.ok} error={sp.error} />
      {routes.length ? (
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {routes.map((r) => {
            const js = (r.jobs as { status: string }[]).filter((j) => j.status !== "cancelled");
            const done = js.filter((j) => j.status === "completed").length;
            return (
              <Link key={r.id} href={`/admin/routes?date=${date}&route=${r.id}`} aria-current={r.id === selected?.id ? "true" : undefined}
                className="rounded-[16px] border border-line bg-white p-4 aria-[current=true]:border-2 aria-[current=true]:border-racing">
                <p className="font-semibold">{name(r)} · {opName.get(r.operator_id ?? "") ?? <span className="text-error">Unassigned</span>}</p>
                <p className="mt-1 text-sm text-muted">{done} of {js.length} done</p>
                <div className="mt-2 h-2 rounded bg-sand"><div className="h-2 rounded bg-racing" style={{ width: `${js.length ? (done / js.length) * 100 : 0}%` }} /></div>
              </Link>
            );
          })}
        </div>
      ) : <Panel><p className="text-muted">No routes on this day.</p></Panel>}

      {selected ? (
        <div className="grid gap-5 xl:grid-cols-[1fr_1.2fr]">
          <Panel title={`Map: ${name(selected)}`} actions={<span className="text-sm text-muted">{stops.length} stops{selected.estimated_duration_minutes ? ` · est. ${Math.round(selected.estimated_duration_minutes / 6) / 10} h` : ""}{selected.estimated_distance_m ? ` · ${(selected.estimated_distance_m / 1000).toFixed(1)} km` : ""}</span>}>
            <StopMap stops={stops} />
            <ul className="mt-3 flex flex-wrap gap-4 text-xs text-muted">{[["completed", "Done"], ["in_progress", "Current"], ["scheduled", "To do"], ["failed", "Failed"]].map(([k, l]) => <li key={k} className="flex items-center gap-1.5"><span className="inline-block size-3 rounded-full" style={{ background: DOT[k!] }} />{l}</li>)}</ul>
            <div className="mt-4 grid gap-3 border-t border-line pt-4">
              <form action={reassignRoute} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="route" value={selected.id} /><input type="hidden" name="back" value={backTo} />
                <label className="flex flex-col gap-1 text-sm font-semibold">Reassign to
                  <select name="operator" className={inputCls} defaultValue={selected.operator_id ?? ""} required>{operators.map((o) => <option key={o.user_id} value={o.user_id}>{o.display_name}</option>)}</select>
                </label>
                <label className="flex flex-col gap-1 text-sm font-semibold">Reason<input name="reason" required placeholder="Operator off sick" className={inputCls} /></label>
                <button className={btnSecondary}>Reassign</button>
              </form>
              <form action={recalculateRoute}><input type="hidden" name="route" value={selected.id} /><input type="hidden" name="back" value={backTo} />
                <button className="text-sm font-semibold text-racing underline">Recalculate stop order</button>
                <span className="ml-2 text-xs text-muted">Uses Google Routes when configured, otherwise street order. Manually placed stops stay put.</span>
              </form>
            </div>
          </Panel>
          <Panel title={`Jobs: ${name(selected)}`}>
            <Table head={["#", "Address", "Bins", "Customer", "Status", ""]}>
              {stops.map((s, i) => {
                const j = s.jobs!;
                return (
                  <tr key={s.id}>
                    <td className={`${td} font-semibold`}>{s.position}</td>
                    <td className={td}>{j.properties?.address_line1}<br /><span className="text-xs text-muted">{j.properties?.postcode}</span></td>
                    <td className={td}>{j.job_type === "one_off" ? "one-off" : j.bin_count}</td>
                    <td className={td}><Link className="hover:underline" href={`/admin/customers/${j.customer_id}`}>{custName.get(j.customer_id) ?? "–"}</Link></td>
                    <td className={td}><StatusChip status={j.status} />{j.completed_at ? <span className="ml-1 text-xs text-muted">{formatTime(j.completed_at)}</span> : null}{j.failure_reason ? <span className="block text-xs text-error">{j.failure_reason}</span> : null}</td>
                    <td className={`${td} whitespace-nowrap`}>
                      {j.status === "scheduled" ? (
                        <span className="flex gap-1">
                          {i > 0 ? <form action={moveStop}><input type="hidden" name="stop" value={s.id} /><input type="hidden" name="position" value={s.position - 1} /><input type="hidden" name="back" value={backTo} /><button aria-label={`Move ${j.properties?.address_line1} up`} className="size-9 rounded-full border border-line">↑</button></form> : null}
                          {i < stops.length - 1 ? <form action={moveStop}><input type="hidden" name="stop" value={s.id} /><input type="hidden" name="position" value={s.position + 1} /><input type="hidden" name="back" value={backTo} /><button aria-label={`Move ${j.properties?.address_line1} down`} className="size-9 rounded-full border border-line">↓</button></form> : null}
                        </span>
                      ) : null}
                      {j.status === "failed" ? (
                        <form action={moveJob} className="flex flex-col gap-1">
                          <input type="hidden" name="job" value={j.id} /><input type="hidden" name="back" value={backTo} />
                          <input type="date" name="date" required min={ukToday()} defaultValue={addDays(ukToday(), 1)} aria-label="New date" className={`${inputCls} min-h-9 text-sm`} />
                          <input name="reason" required defaultValue="Re-visit after failed access" aria-label="Reason" className={`${inputCls} min-h-9 text-sm`} />
                          <button className="text-sm font-semibold text-racing underline">Reschedule failed job</button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </Table>
          </Panel>
        </div>
      ) : null}
    </>
  );
}
