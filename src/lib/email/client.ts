import "server-only";
import { env, requireIntegration } from "@/lib/env";

/** Transactional email through a Resend-compatible HTTP API. */
export async function sendEmail(to: string, subject: string, text: string, opts: { headers?: Record<string, string> } = {}) {
  requireIntegration("email");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env().EMAIL_PROVIDER_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env().EMAIL_FROM, to: [to], subject, text, headers: opts.headers }),
    signal: AbortSignal.timeout(10000),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!res.ok) throw new Error(`Email provider error ${res.status}: ${body.message ?? "unknown"}`);
  return { id: body.id ?? null };
}
