import { NextResponse } from "next/server";
import { isConfigured } from "@/lib/env";
import { isAuthorisedCron } from "@/lib/http/cron";
import { lastSundayOnOrBefore, ukToday } from "@/lib/domain/dates";
import { liveTransferApi } from "@/lib/services/deps";
import { runPayouts } from "@/lib/services/payouts";
import { createAdminClient } from "@/lib/supabase/admin";
import { must } from "@/lib/supabase/must";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Weekly operator payouts (Stripe Connect). Safe to re-run: transfers are claimed once per operator and period. */
export async function GET(req: Request) {
  if (!isAuthorisedCron(req)) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  if (!isConfigured("stripeConnect")) return NextResponse.json({ skipped: "Stripe Connect is not configured" });
  const db = createAdminClient();
  const periodEnd = lastSundayOnOrBefore(ukToday());
  const results = await runPayouts(db, liveTransferApi(), periodEnd);
  await must(db.from("audit_logs").insert({ actor_id: null, action: "finance.payouts_run", entity_type: "payout_run", entity_id: periodEnd, after: JSON.parse(JSON.stringify(results)), reason: "Scheduled weekly payouts" }));
  return NextResponse.json({ periodEnd, created: results.filter((r) => r.status === "created").length, failed: results.filter((r) => r.status === "failed").length });
}
