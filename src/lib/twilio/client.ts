import "server-only";
import twilio from "twilio";
import { env, requireIntegration } from "@/lib/env";

/** UK numbers to E.164: "07700 900123" -> "+447700900123". */
export function toE164UK(phone: string): string | null {
  const s = phone.replace(/[\s()-]/g, "");
  if (/^\+44\d{9,10}$/.test(s)) return s;
  if (/^0\d{9,10}$/.test(s)) return `+44${s.slice(1)}`;
  if (/^44\d{9,10}$/.test(s)) return `+${s}`;
  return null;
}

export async function sendSms(to: string, body: string, opts: { whatsapp?: boolean; statusCallback?: string } = {}) {
  requireIntegration("twilio");
  const e = env();
  const client = twilio(e.TWILIO_ACCOUNT_SID!, e.TWILIO_AUTH_TOKEN!);
  const num = toE164UK(to);
  if (!num) throw new Error("Invalid UK phone number");
  if (opts.whatsapp && !e.TWILIO_WHATSAPP_NUMBER) throw new Error("WhatsApp sender not configured");
  const msg = await client.messages.create({
    to: opts.whatsapp ? `whatsapp:${num}` : num,
    from: opts.whatsapp ? `whatsapp:${e.TWILIO_WHATSAPP_NUMBER}` : e.TWILIO_PHONE_NUMBER!,
    body,
    statusCallback: opts.statusCallback,
  });
  return { id: msg.sid, status: msg.status };
}

/** Verifies the X-Twilio-Signature on status callbacks. */
export function verifyTwilioSignature(signature: string | null, url: string, params: Record<string, string>): boolean {
  const token = env().TWILIO_AUTH_TOKEN;
  if (!token || !signature) return false;
  return twilio.validateRequest(token, signature, url, params);
}
