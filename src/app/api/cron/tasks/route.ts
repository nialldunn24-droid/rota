import { NextResponse } from "next/server";
import { isAuthorisedCron } from "@/lib/http/cron";
import { liveTaskDeps } from "@/lib/services/deps";
import { runDueTasks } from "@/lib/services/tasks";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Runs due background tasks (messages, Direct Debit changes, one-off charges). */
export async function GET(req: Request) {
  if (!isAuthorisedCron(req)) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  const db = createAdminClient(), deps = liveTaskDeps();
  // Expires unanswered offers, moves requests on and frees unpaid slots before sending what that queues.
  const { data: swept, error } = await db.rpc("sweep_bookings");
  if (error) console.error("sweep_bookings failed", error.message);
  const results = [];
  const started = Date.now();
  // Drain in batches while there is time left in the invocation.
  while (Date.now() - started < 45_000) {
    const batch = await runDueTasks(db, deps, 25);
    results.push(...batch);
    if (batch.length < 25) break;
  }
  return NextResponse.json({ ran: results.length, failed: results.filter((r) => !r.ok).length, bookings: swept ?? null });
}
