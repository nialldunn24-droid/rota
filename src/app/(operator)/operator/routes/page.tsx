import Link from "next/link";
import { OpBar } from "@/components/operator/bar";
import { SyncBar } from "@/components/operator/shell";
import { StopList } from "@/components/operator/stops";
import { requireRole } from "@/lib/auth/session";
import { formatDay, isISODate, ukToday } from "@/lib/domain/dates";
import { getRoutesOn } from "@/lib/services/operator";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Route" };
export const dynamic = "force-dynamic";

export default async function RoutesPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const user = await requireRole("operator", "/operator/routes");
  const sp = await searchParams;
  const today = ukToday();
  const date = sp.date && isISODate(sp.date) ? sp.date : today;
  const db = await createClient();
  const [routes, { data: upcoming }] = await Promise.all([
    getRoutesOn(user.id, date),
    db.from("routes").select("service_date, route_templates(name), route_stops(count)").eq("operator_id", user.id).gte("service_date", today).order("service_date").limit(8),
  ]);
  const total = routes.reduce((s, r) => s + r.stops.length, 0);
  return (
    <>
      <OpBar title={routes.length ? `Route · ${total} ${total === 1 ? "job" : "jobs"}` : "Route"} sub={date === today ? undefined : formatDay(date)}
        right={<span className="text-right text-[15px] text-[#C9D8CF]">{routes.map((r) => r.name).join(", ")}</span>} />
      <SyncBar />
      <div className="flex flex-col gap-5 p-4">
        {routes.length ? routes.map((r) => (
          <section key={r.routeId} aria-label={r.name}>
            {routes.length > 1 ? <h2 className="mb-2 text-lg font-bold">{r.name}</h2> : null}
            <StopList stops={r.stops} canWork={date <= today} />
          </section>
        )) : <p className="rounded-[20px] bg-racing p-5 text-lg">No jobs on {formatDay(date)}.</p>}
        {upcoming?.length ? (
          <section>
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-[.08em] text-[#C9D8CF]">Your days</h2>
            <ul className="flex flex-col gap-2">
              {upcoming.map((u) => {
                const n = (u.route_stops as unknown as { count: number }[])[0]?.count ?? 0;
                return (
                  <li key={u.service_date + (u.route_templates as unknown as { name: string } | null)?.name}>
                    <Link href={`/operator/routes?date=${u.service_date}`} aria-current={u.service_date === date ? "true" : undefined}
                      className="flex min-h-16 items-center justify-between rounded-[16px] border-2 border-op-line px-4 text-lg aria-[current=true]:border-zest">
                      <span className="font-bold">{u.service_date === today ? "Today" : formatDay(u.service_date)}</span>
                      <span className="text-[#C9D8CF]">{(u.route_templates as unknown as { name: string } | null)?.name} · {n} {n === 1 ? "job" : "jobs"}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  );
}
