import "server-only";
import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

/**
 * Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. Without a configured
 * secret every cron call is refused, so the endpoints are never open.
 */
export function isAuthorisedCron(req: Request): boolean {
  const secret = env().CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Classifies an inbound SMS body as an opt-out/opt-in keyword (Twilio's standard set). */
export function smsKeyword(body: string | null | undefined): "stop" | "start" | null {
  const w = (body ?? "").trim().toUpperCase();
  if (["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT", "REVOKE"].includes(w)) return "stop";
  if (["START", "UNSTOP", "YES", "OPTIN"].includes(w)) return "start";
  return null;
}
