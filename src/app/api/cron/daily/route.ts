import { NextResponse } from "next/server";
import { isAuthorisedCron } from "@/lib/http/cron";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Daily upkeep: rolling job generation, day-before reminders, earnings release, campaign status. */
export async function GET(req: Request) {
  if (!isAuthorisedCron(req)) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  const { data, error } = await createAdminClient().rpc("run_daily_maintenance");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}
