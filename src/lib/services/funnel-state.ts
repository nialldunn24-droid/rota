import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import { env } from "@/lib/env";

/**
 * Booking funnel progress, kept in a signed httpOnly cookie so steps survive
 * reloads without an account. Prices are never stored here: they are always
 * recomputed from the database on the server.
 */
const stateSchema = z.object({
  postcode: z.string(),
  sector: z.string(),
  firstDate: z.string().nullable(),
  areaName: z.string().nullable(),
  address: z.object({
    line1: z.string(), line2: z.string().nullable(), town: z.string(), uprn: z.string().nullable(),
    lat: z.number().nullable(), lng: z.number().nullable(), source: z.enum(["provider", "manual"]),
  }).optional(),
  collectionDay: z.number().int().min(1).max(7).nullable().optional(),
  collectionSource: z.enum(["customer_confirmed", "unknown"]).optional(),
  bins: z.number().int().min(1).max(10).optional(),
  details: z.object({ fullName: z.string(), email: z.string(), mobile: z.string(), accessNotes: z.string().nullable(), marketingConsent: z.boolean() }).optional(),
  subscriptionId: z.string().uuid().optional(),
});
export type FunnelState = z.infer<typeof stateSchema>;

const COOKIE = "rota_booking";

function sign(payload: string): string {
  return createHmac("sha256", `funnel:${env().SUPABASE_SERVICE_ROLE_KEY}`).update(payload).digest("base64url");
}

export async function readFunnel(): Promise<FunnelState | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  const [payload, sig] = raw.split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const parsed = stateSchema.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
  return parsed.success ? parsed.data : null;
}

export async function writeFunnel(state: FunnelState): Promise<void> {
  const payload = Buffer.from(JSON.stringify(stateSchema.parse(state))).toString("base64url");
  (await cookies()).set(COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 7,
  });
}

export async function clearFunnel(): Promise<void> {
  (await cookies()).delete(COOKIE);
}
