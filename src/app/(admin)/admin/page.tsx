import type { Tables } from "@/types/database";
import Link from "next/link";
import { Kpi, PageHead, Panel, Table, Tabs, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { addDays, formatDayLong, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { must } from "@/lib/supabase/must";

export const metadata = { title: "Overview" };
export const dynamic = "force-dynamic";

type Metrics = {
  mrr_pence: number; subscribers: number; net_new: number; churn_bps: number; operators_active: number; operators_pending: number;
  jobs_today: number; jobs_week: number; completed_today: number; failed_today: number; areas_active: number; areas_total: number;
  outstanding_payouts_pence: number; seasonal_revenue_pence: number; seasonal_orders: number;
};

/** Weekly MRR from subscription start and cancellation times (no stored snapshots needed). */
function mrrSeries(subs: { monthly_price_pence: number; activated_at: string | null; cancelled_at: string | null }[], weeks: number) {
  const now = Date.now();
  return Array.from({ length: weeks }, (_, i) => {
    const t = now - (weeks - 1 - i) * 7 * 86400_000;
    const v = subs.filter((s) => s.activated_at && Date.parse(s.activated_at) <= t && (!s.cancelled_at || Date.parse(s.cancelled_at) > t))
      .reduce((a, s) => a + Number(s.monthly_price_pence), 0);
    return { t, v };
  });
}

function Sparkline({ points }: { points: { t: number; v: number }[] }) {
  const max = Math.max(1, ...points.map((p) => p.v));
  const w = 560, h = 160, step = w / Math.max(1, points.length - 1);
  const xy = points.map((p, i) => [i * step, h - (p.v / max) * (h - 12) - 6] as const);
  const last = points.at(-1)!;
  return (
    <figure>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-44 w-full" role="img" aria-label={`MRR over ${points.length} weeks, now ${formatPence(last.v, { compact: true })}`}>
        {[0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2={w} y1={h * f} y2={h * f} stroke="#E9E5D8" />)}
        <polyline points={xy.map((p) => p.join(",")).join(" ")} fill="none" stroke="#0E3B2E" strokeWidth="3" strokeLinejoin="round" />
        <circle cx={xy.at(-1)![0]} cy={xy.at(-1)![1]} r="5" fill="#E4F05A" stroke="#0E3B2E" strokeWidth="2" />
      </svg>
      <figcaption className="mt-1 flex justify-between text-xs text-muted">
        <span>{new Date(points[0]!.t).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
        <span className="font-semibold text-racing">{formatPence(last.v, { compact: true })} a month</span>
      </figcaption>
    </figure>
  );
}

export default async function AdminOverview({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  await requireRole("admin", "/admin");
  const sp = await searchParams;
  const days = [7, 30, 90].includes(Number(sp.days)) ? Number(sp.days) : 30;
  const today = ukToday();
  const db = await createClient();
  const [market, byService, metrics, subs, routes, failed, applicants, pastDue, deadTasks, campaigns, areas] = await Promise.all([
    must(db.rpc("marketplace_metrics", { p_days: days })) as Promise<unknown> as Promise<Record<string, number>>,
    must(db.rpc("revenue_by_service", { p_days: days })) as unknown as Promise<{ product_id: string; service: string; visits: number; gmv_pence: number; revenue_pence: number }[]>,
    must(db.rpc("admin_metrics", { p_days: days })) as Promise<unknown> as Promise<Metrics>,
    must(db.from("subscriptions").select("monthly_price_pence,activated_at,cancelled_at").not("activated_at", "is", null)),
    must(db.from("routes").select("id,status,route_template_id, route_templates(name), operator_profiles(display_name), jobs(status)").eq("service_date", today).order("route_template_id")),
    must(db.from("jobs").select("id,failure_reason, properties(address_line1, service_areas(name))").eq("service_date", today).eq("status", "failed")),
    must(db.from("operator_profiles").select("user_id,display_name,business_name").eq("status", "applicant").not("submitted_at", "is", null)),
    db.from("subscriptions").select("id", { count: "exact", head: true }).eq("status", "past_due"),
    // System tables have no client grants; read with the service role after the admin check above.
    createAdminClient().from("background_tasks").select("id", { count: "exact", head: true }).eq("status", "failed"),
    must(db.from("campaigns").select("id,name,status,offer_price_pence").in("status", ["sending", "sent", "scheduled"]).order("created_at", { ascending: false }).limit(3)),
    must(db.from("staff_service_areas").select("name,status,sector,route_template_id")) as Promise<Pick<Tables<"service_areas">, "name" | "status" | "sector" | "route_template_id">[]>,
  ]);
  // Capacity helpers are internal functions, called with the service role after the admin check above.
  const system = createAdminClient();
  const capacities = await Promise.all(routes.map(async (r) => {
    const [{ data: cap }, { data: booked }] = await Promise.all([
      system.rpc("route_daily_capacity", { p_template: r.route_template_id, p_date: today }),
      system.rpc("route_booked_jobs", { p_template: r.route_template_id, p_date: today }),
    ]);
    return cap ? Math.round((Number(booked ?? 0) / Number(cap)) * 100) : null;
  }));
  // Look-ahead capacity: the busiest route day in the next 4 weeks per template.
  const templates = [...new Set(areas.map((a) => a.route_template_id).filter(Boolean))] as string[];
  const lookahead = await Promise.all(templates.map(async (t) => {
    const { data: r } = await db.from("routes").select("service_date").eq("route_template_id", t).gte("service_date", today).lte("service_date", addDays(today, 28)).order("service_date").limit(1).maybeSingle();
    if (!r) return null;
    const [{ data: cap }, { data: booked }] = await Promise.all([system.rpc("route_daily_capacity", { p_template: t, p_date: r.service_date }), system.rpc("route_booked_jobs", { p_template: t, p_date: r.service_date })]);
    return cap ? { template: t, pct: Math.round((Number(booked ?? 0) / Number(cap)) * 100), date: r.service_date } : null;
  }));
  const hot = lookahead.filter((x): x is NonNullable<typeof x> => !!x && x.pct >= 90);
  const campaignRevenue = await Promise.all(campaigns.map(async (c) => {
    const { data } = await db.from("service_orders").select("price_pence").eq("campaign_id", c.id).neq("status", "cancelled");
    return { ...c, orders: data?.length ?? 0, revenue: (data ?? []).reduce((s, o) => s + Number(o.price_pence), 0) };
  }));
  const series = mrrSeries(subs, 12);
  const prevMrr = series.at(-5)?.v ?? 0;
  const mrrDelta = prevMrr ? ((Number(metrics.mrr_pence) - prevMrr) / prevMrr) * 100 : null;
  const districts = [...new Set(areas.filter((a) => a.status === "active").map((a) => a.sector.split(" ")[0]))].join(", ");
  const doneOrFailed = Number(metrics.completed_today) + Number(metrics.failed_today);
  const attention: { tag: string; tone: string; text: React.ReactNode }[] = [];
  if (market.requests_unmatched) attention.push({ tag: "Bookings", tone: "bg-[#FBEAE9] text-error", text: <>{market.requests_unmatched} {market.requests_unmatched === 1 ? "request has" : "requests have"} no partner. <Link className="underline" href="/admin/bookings?status=unmatched">Assign</Link>.</> });
  if (market.tickets_open) attention.push({ tag: "Cases", tone: "bg-[#FFF3DC] text-[#7A4A00]", text: <>{market.tickets_open} open {market.tickets_open === 1 ? "case" : "cases"}. <Link className="underline" href="/admin/tickets">Open</Link>.</> });
  if (failed.length) attention.push({ tag: "Failed", tone: "bg-[#FBEAE9] text-error", text: <>{failed.length} {failed.length === 1 ? "job" : "jobs"} today: {failed.map((f) => `${(f.properties as unknown as { address_line1: string } | null)?.address_line1} (${f.failure_reason})`).join(", ")}. <Link className="underline" href="/admin/jobs?status=failed">Reschedule or contact</Link>.</> });
  for (const h of hot) attention.push({ tag: "Capacity", tone: "bg-[#FFF3DC] text-[#7A4A00]", text: <>{areas.find((a) => a.route_template_id === h.template)?.name.split(":")[0]} route at {h.pct}% on {formatDayLong(h.date)}. <Link className="underline" href="/admin/coverage">Pause sign-ups or add capacity</Link>.</> });
  if (pastDue.count) attention.push({ tag: "Payments", tone: "bg-[#FFF3DC] text-[#7A4A00]", text: <>{pastDue.count} {pastDue.count === 1 ? "subscription is" : "subscriptions are"} past due. <Link className="underline" href="/admin/subscriptions?status=past_due">Review</Link>.</> });
  for (const a of applicants) attention.push({ tag: "Partner", tone: "bg-mist text-moss", text: <>{a.business_name ?? a.display_name} has applied. <Link className="underline" href={`/admin/operators/${a.user_id}`}>Review</Link>.</> });
  if (deadTasks.count) attention.push({ tag: "System", tone: "bg-[#FBEAE9] text-error", text: <>{deadTasks.count} background {deadTasks.count === 1 ? "task has" : "tasks have"} failed permanently. <Link className="underline" href="/admin/settings#tasks">Inspect</Link>.</> });

  return (
    <>
      <PageHead kicker={`${formatDayLong(today)}${districts ? ` · ${districts}` : ""}`} title="Overview"
        actions={<Tabs items={[7, 30, 90].map((d) => ({ href: `/admin?days=${d}`, label: `Last ${d} days`, active: d === days }))} />} />
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Kpi label="Completed work (GMV)" value={formatPence(Number(market.gmv_pence), { compact: true })} note={`${market.visits_completed} visits completed`} />
        <Kpi label="ROTA revenue" value={formatPence(Number(market.revenue_pence), { compact: true })} note={`${formatPence(Number(market.collected_pence), { compact: true })} collected, ${formatPence(Number(market.refunded_pence), { compact: true })} refunded`} />
        <Kpi label="New bookings" value={String(market.bookings_new)} note={`${market.bookings_cancelled} cancelled`} />
        <Kpi label="Waiting for a partner" value={String(Number(market.requests_open) + Number(market.requests_unmatched))} tone={market.requests_unmatched ? "bad" : "muted"} note={market.requests_unmatched ? `${market.requests_unmatched} need assigning` : "None need assigning"} />
        <Kpi label="Customers" value={String(market.customers_total)} note={`${market.customers_active} active`} />
        <Kpi label="Active subscriptions" value={String(market.subscriptions_active)} note="Across all services" />
        <Kpi label="Approved partners" value={String(market.partners_approved)} tone={market.applications_pending ? "warn" : "muted"} note={market.applications_pending ? `${market.applications_pending} to review` : "No applications waiting"} />
        <Kpi label="Open cases" value={String(market.tickets_open)} tone={market.tickets_open ? "warn" : "muted"} />
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Panel title="Needs attention">
          {attention.length ? (
            <ul className="flex flex-col gap-3">
              {attention.map((a, i) => (
                <li key={i} className="flex gap-3 text-sm leading-relaxed"><span className={`inline-flex h-6 flex-none items-center rounded-full px-2.5 text-xs font-semibold ${a.tone}`}>{a.tag}</span><span>{a.text}</span></li>
              ))}
            </ul>
          ) : <p className="text-muted">Nothing needs attention right now.</p>}
        </Panel>
        <Panel title="By service"><Table head={["Service", "Visits", "Completed work", "ROTA revenue"]} empty="Completed visits appear here.">{byService.map((r) => <tr key={r.product_id}><td className={td}><Link className="font-semibold text-racing hover:underline" href={`/admin/services/${r.product_id}`}>{r.service}</Link></td><td className={td}>{r.visits}</td><td className={td}>{formatPence(Number(r.gmv_pence))}</td><td className={td}>{formatPence(Number(r.revenue_pence))}</td></tr>)}</Table></Panel>
      </div>
      <h2 className="mt-3 text-2xl font-extrabold text-racing">Bin rounds and today</h2>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Kpi label="Monthly recurring revenue" value={formatPence(Number(metrics.mrr_pence), { compact: true })} tone={mrrDelta == null ? "muted" : mrrDelta >= 0 ? "good" : "bad"}
          note={mrrDelta == null ? "No history yet" : `${mrrDelta >= 0 ? "▲" : "▼"} ${Math.abs(mrrDelta).toFixed(1)}% vs 4 weeks ago`} />
        <Kpi label="Active subscribers" value={Number(metrics.subscribers).toLocaleString("en-GB")} tone={metrics.net_new >= 0 ? "good" : "bad"} note={`${metrics.net_new >= 0 ? "▲" : "▼"} ${Math.abs(metrics.net_new)} net new in ${days} days`} />
        <Kpi label="Churn" value={`${(metrics.churn_bps / 100).toFixed(1)}%`} note={`Cancelled in the last ${days} days`} />
        <Kpi label="Jobs scheduled today" value={String(metrics.jobs_today)} note={`${metrics.jobs_week} this week`} />
        <Kpi label="Completed today" value={String(metrics.completed_today)} tone="good" note={metrics.jobs_today ? `${Math.round((doneOrFailed / metrics.jobs_today) * 100)}% of today's jobs closed` : "No jobs today"} />
        <Kpi label="Failed jobs today" value={String(metrics.failed_today)} tone={metrics.failed_today ? "bad" : "muted"} note={failed.length ? [...new Set(failed.map((f) => f.failure_reason))].slice(0, 2).join(", ") : "None"} />
        <Kpi label="Areas open" value={`${metrics.areas_active} of ${metrics.areas_total}`} tone={hot.length ? "warn" : "muted"} note={hot.length ? `${hot.length} route${hot.length === 1 ? "" : "s"} at 90%+ capacity` : "Capacity OK"} />
      </div>
      <Panel title="MRR, last 12 weeks"><Sparkline points={series} /></Panel>
      <Panel title="Today's routes" actions={<Link href="/admin/routes" className="text-sm font-semibold text-racing underline-offset-4 hover:underline">Open routes</Link>}>
        <Table head={["Round and partner", "Jobs", "Done", "Capacity", "Status"]} empty="No routes today.">
          {routes.map((r, i) => {
            const jobs = (r.jobs as { status: string }[]).filter((j) => j.status !== "cancelled");
            const done = jobs.filter((j) => j.status === "completed").length;
            const cap = capacities[i];
            return (
              <tr key={r.id}>
                <td className={td}><Link href={`/admin/routes?route=${r.id}`} className="font-semibold text-racing hover:underline">{(r.route_templates as unknown as { name: string } | null)?.name}</Link> · {(r.operator_profiles as unknown as { display_name: string } | null)?.display_name ?? <span className="text-error">Unassigned</span>}</td>
                <td className={td}>{jobs.length}</td><td className={td}>{done}</td>
                <td className={`${td} ${cap != null && cap >= 90 ? "font-semibold text-[#7A4A00]" : ""}`}>{cap == null ? "–" : `${cap}%`}</td>
                <td className={td}><StatusChip status={r.status} /></td>
              </tr>
            );
          })}
        </Table>
      </Panel>
      <Panel title="Seasonal revenue" actions={<Link href="/admin/campaigns" className="text-sm font-semibold text-racing underline-offset-4 hover:underline">Campaigns</Link>}>
        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-[12px] bg-mist p-4"><p className="kicker">One-off orders, {days} days</p><p className="mt-1 font-display text-3xl font-extrabold text-racing">{formatPence(Number(metrics.seasonal_revenue_pence), { compact: true })}</p><p className="text-sm text-muted">{metrics.seasonal_orders} orders</p></div>
          {campaignRevenue.map((c) => (
            <div key={c.id} className="rounded-[12px] border border-line p-4"><p className="font-semibold">{c.name}</p><p className="mt-1 font-display text-3xl font-extrabold text-racing">{formatPence(c.revenue, { compact: true })}</p><p className="text-sm text-muted">{c.orders} orders · {c.status}</p></div>
          ))}
        </div>
      </Panel>
    </>
  );
}
