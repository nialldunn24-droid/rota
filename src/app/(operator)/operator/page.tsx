import Link from "next/link";
import { OpBar } from "@/components/operator/bar";
import { OnlinePill, SyncBar } from "@/components/operator/shell";
import { TodaySummary } from "@/components/operator/stops";
import { requireRole } from "@/lib/auth/session";
import { formatDay, ukToday } from "@/lib/domain/dates";
import { firstName } from "@/lib/domain/templates";
import { getNextRoute, getRoutesOn } from "@/lib/services/operator";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Europe/London" }).format(new Date()));
  return h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening";
}

function finishTime(minutesLeft: number) {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(new Date(Date.now() + minutesLeft * 60_000));
}

export default async function OperatorToday() {
  const user = await requireRole("operator", "/operator");
  const today = ukToday();
  const db = await createClient();
  const [{ data: profile }, routes] = await Promise.all([
    db.from("profiles").select("full_name").eq("id", user.id).single(),
    getRoutesOn(user.id, today),
  ]);
  const stops = routes.flatMap((r) => r.stops);
  const payable = stops.filter((s) => !["skipped", "cancelled", "failed"].includes(s.status));
  const expected = payable.reduce((s, x) => s + x.earnPence, 0);
  const earned = stops.filter((s) => s.status === "completed").reduce((s, x) => s + x.earnPence, 0);
  const open = stops.filter((s) => s.status === "scheduled" || s.status === "in_progress").length;
  const est = routes.reduce((s, r) => s + (r.estimatedMinutes ?? 0), 0);
  const perStop = stops.length ? (est || stops.length * 12) / stops.length : 12;
  const next = routes.length ? null : await getNextRoute(user.id, today);

  return (
    <>
      <OpBar sub={formatDay(today)} title={`${greeting()}, ${firstName(profile?.full_name ?? "")}`} right={<OnlinePill />} />
      <SyncBar />
      <div className="flex flex-col gap-3 p-4">
        {routes.length ? (
          <TodaySummary stops={stops} expectedPence={expected} earnedPence={earned} finish={open ? finishTime(open * perStop) : null} />
        ) : (
          <div className="rounded-[20px] bg-racing p-5">
            <p className="font-display text-2xl font-extrabold">No route today.</p>
            {next ? (
              <p className="mt-2 text-lg">Next: <strong>{formatDay(next.date)}</strong> · {next.name} · {next.jobs} {next.jobs === 1 ? "job" : "jobs"}</p>
            ) : <p className="mt-2 text-lg text-[#C9D8CF]">Nothing is scheduled for you yet. The office will be in touch.</p>}
            {next ? <Link href={`/operator/routes?date=${next.date}`} className="mt-4 flex min-h-16 items-center justify-center rounded-[16px] border-[3px] border-zest text-lg font-bold text-zest">Preview route</Link> : null}
          </div>
        )}
      </div>
    </>
  );
}
