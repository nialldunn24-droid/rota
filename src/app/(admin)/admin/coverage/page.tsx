import Link from "next/link";
import { Flash, PageHead, Panel, Table, btnPrimary, btnSecondary, inputCls, lab, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { formatPence } from "@/lib/domain/money";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import type { Tables } from "@/types/database";
import { assignAreaOperator, createArea, createRouteTemplate, setAreaRoute, setAreaStatus, setRouteCapacity } from "../actions";
import { saveRegion } from "../market-actions";

export const metadata = { title: "Coverage" };
export const dynamic = "force-dynamic";
const STATUSES = ["live", "planned", "paused"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
type Geo = { district: string; region: string | null; searches: number; uncovered: number; waitlist: number; partners: number; services_covered: number; bookings: number; gmv_pence: number };

export default async function CoveragePage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireRole("admin", "/admin/coverage");
  const db = await createClient(), sp = await searchParams;
  const [geo, regions, areas, templates, capacity, partners, coverage, wanted] = await Promise.all([
    must(db.rpc("geography_report", { p_days: 90 })) as unknown as Promise<Geo[]>, must(db.from("regions").select("*").order("sort_order")),
    must(db.from("staff_service_areas").select("*").order("sector")) as unknown as Promise<Tables<"service_areas">[]>, must(db.from("route_templates").select("id,name,service_weekday").eq("active", true).order("name")),
    must(db.from("route_capacity").select("route_template_id,daily_capacity,effective_from").order("effective_from")), must(db.from("operator_profiles").select("user_id,business_name,display_name").eq("status", "approved").order("display_name")),
    must(db.from("operator_coverage").select("operator_id,service_area_id").eq("active", true)), must(db.from("waitlist_entries").select("product_id, service_products(name)").eq("wants_to_operate", false).not("product_id", "is", null)),
  ]);
  const name = (id: string) => { const p = partners.find((x) => x.user_id === id); return p?.business_name ?? p?.display_name ?? "–"; };
  // Unmet demand first: searches that found nothing, then people waiting.
  const rows = [...geo].sort((a, b) => Number(b.uncovered) + 3 * Number(b.waitlist) - Number(a.uncovered) - 3 * Number(a.waitlist) || a.district.localeCompare(b.district, "en", { numeric: true }));
  const active = (g: Geo) => [g.searches, g.waitlist, g.partners, g.bookings].some((n) => Number(n) > 0), busy = rows.filter(active), quiet = rows.filter((g) => !active(g));
  const services = Object.entries(wanted.reduce<Record<string, number>>((m, x) => { const n = (x.service_products as unknown as { name: string } | null)?.name; if (n) m[n] = (m[n] ?? 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
  const cap = (t: string) => capacity.filter((c) => c.route_template_id === t).at(-1)?.daily_capacity;
  return (
    <>
      <PageHead title="Coverage" /><Flash ok={sp.ok} error={sp.error} />
      <Panel title="Where partners are needed"><p className="mb-3 text-[15px] text-muted">Last 90 days. Districts with the most unmet demand come first.{services.length ? ` Most wanted on waitlists: ${services.slice(0, 4).map(([n, c]) => `${n} (${c})`).join(", ")}.` : ""}</p>
        <Table head={["District", "Region", "Searches", "Found nothing", "Waiting", "Partners", "Services", "Bookings", "Completed value"]} empty="No regions or searches yet.">{busy.map((g) => <tr key={g.district}><td className={`${td} font-semibold`}>{g.district}</td><td className={td}>{g.region ?? "–"}</td><td className={td}>{g.searches}</td><td className={`${td} ${Number(g.uncovered) ? "font-semibold text-error" : ""}`}>{g.uncovered}</td><td className={td}>{g.waitlist}</td><td className={`${td} ${Number(g.partners) ? "" : "text-error"}`}>{g.partners}</td><td className={td}>{g.services_covered}</td><td className={td}>{g.bookings}</td><td className={td}>{formatPence(Number(g.gmv_pence))}</td></tr>)}</Table>{quiet.length ? <p className="mt-3 text-[15px] text-muted">No demand or partners yet: {quiet.map((g) => g.district).join(", ")}.</p> : null}</Panel>
      <Panel title="Regions"><p className="mb-3 text-[15px] text-muted">Used on the coverage page and to help partners pick postcodes. What customers can book always depends on real partner coverage, not on this list.</p>
        <ul className="flex flex-col gap-4">{[...regions, null].map((r) => <li key={r?.id ?? "new"}><form action={saveRegion} className="flex flex-wrap items-end gap-3"><input type="hidden" name="id" value={r?.id ?? ""} /><label className={lab}>{r ? "Region" : "New region"}<input name="name" required defaultValue={r?.name} className={`${inputCls} w-44`} /></label><label className={`${lab} min-w-60 flex-1`}>Districts<input name="districts" required defaultValue={r?.districts.join(", ")} placeholder="TS1, TS2" className={inputCls} /></label><label className={lab}>Status<select name="status" defaultValue={r?.status ?? "planned"} className={inputCls}>{STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</select></label><button className={r ? btnSecondary : btnPrimary}>{r ? "Save" : "Add"}</button></form></li>)}</ul></Panel>
      <Panel title="Bin rounds by postcode sector"><p className="mb-3 text-[15px] text-muted">A sector needs a round and a confirmed partner before it can open. Other sectors use partner matching.</p>
        <Table head={["Sector", "Status", "Round", "Partner", "Change"]} empty="No bin round sectors.">{areas.map((a) => <tr key={a.id}><td className={td}><b>{a.sector}</b><span className="block text-muted">{a.name}</span></td><td className={td}><StatusChip status={a.status} /></td>
          <td className={td}><form action={setAreaRoute} className="flex gap-2"><input type="hidden" name="area" value={a.id} /><select name="template" aria-label={`Round for ${a.sector}`} defaultValue={a.route_template_id ?? ""} required className={`${inputCls} max-w-44`}><option value="">None</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select><button className="font-semibold underline">Set</button></form></td>
          <td className={td}><p>{coverage.filter((c) => c.service_area_id === a.id).map((c) => name(c.operator_id)).join(", ") || "None"}</p><form action={assignAreaOperator} className="mt-1 flex gap-2"><input type="hidden" name="area" value={a.id} /><select name="operator" aria-label={`Partner for ${a.sector}`} required className={`${inputCls} max-w-44`}><option value="">Add partner</option>{partners.map((p) => <option key={p.user_id} value={p.user_id}>{name(p.user_id)}</option>)}</select><button className="font-semibold underline">Confirm</button></form></td>
          <td className={td}><form action={setAreaStatus} className="flex gap-2"><input type="hidden" name="area" value={a.id} /><select name="status" aria-label={`Status for ${a.sector}`} defaultValue={a.status} className={inputCls}><option value="inactive">Inactive</option><option value="waitlist">Waitlist</option><option value="active">Active</option><option value="paused">Paused</option></select><input name="reason" aria-label="Reason" placeholder="Reason" className={`${inputCls} w-28`} /><button className="font-semibold underline">Save</button></form></td></tr>)}</Table></Panel>
      <div className="grid items-start gap-5 xl:grid-cols-3">
        <Panel title="Rounds"><ul className="flex flex-col gap-3">{templates.map((t) => <li key={t.id}><form action={setRouteCapacity} className="flex items-end justify-between gap-2"><input type="hidden" name="template" value={t.id} /><label className={lab}>{t.name}, {DAYS[t.service_weekday - 1]}<input name="capacity" type="number" min={0} max={500} required defaultValue={cap(t.id)} className={inputCls} /></label><button className={btnSecondary}>Save jobs a day</button></form></li>)}</ul></Panel>
        <Panel title="Add a round"><form action={createRouteTemplate} className="flex flex-col gap-3"><label className={lab}>Name<input name="name" required className={inputCls} /></label><label className={lab}>Day<select name="weekday" className={inputCls}>{DAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></label><label className={lab}>Jobs a day<input name="capacity" type="number" min={1} max={500} defaultValue={40} className={inputCls} /></label>{["operator", "backup"].map((k) => <label key={k} className={lab}>{k === "operator" ? "Partner" : "Backup partner"}<select name={k} className={inputCls}><option value="">None yet</option>{partners.map((p) => <option key={p.user_id} value={p.user_id}>{name(p.user_id)}</option>)}</select></label>)}<button className={`${btnPrimary} self-start`}>Add round</button></form></Panel>
        <Panel title="Add a sector"><form action={createArea} className="flex flex-col gap-3"><label className={lab}>Postcode sector<input name="sector" required placeholder="DH6 1" className={inputCls} /></label><label className={lab}>Name<input name="name" required className={inputCls} /></label><label className={lab}>Round<select name="template" className={inputCls}><option value="">None yet</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label><button className={`${btnPrimary} self-start`}>Add sector</button></form></Panel>
      </div>
      <p className="text-sm text-muted">Partners set their own coverage in their app. See each one under <Link className="underline" href="/admin/operators">Partners</Link>.</p>
    </>
  );
}
