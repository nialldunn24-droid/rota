import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Enums } from "@/types/database";
import { decideDelivery, type Preferences } from "@/lib/domain/consent";
import { firstName, renderTemplate } from "@/lib/domain/templates";
import { formatDay, formatDayLong } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";

type Db = SupabaseClient<Database>;
type Channel = Enums<"notification_channel">;

export interface MessagingDeps {
  appUrl: string;
  sendSms(to: string, body: string, opts: { whatsapp?: boolean }): Promise<{ id: string }>;
  sendEmail(to: string, subject: string, text: string, opts: { headers?: Record<string, string> }): Promise<{ id: string | null }>;
  smsConfigured: boolean;
  emailConfigured: boolean;
}

export interface NotificationTask {
  template: string;
  profile_id: string;
  category: Enums<"notification_category">;
  vars?: Record<string, unknown>;
  campaign_id?: string;
  channels?: Channel[];
}

/** Turns raw values into display strings ("2026-09-04" -> "Thu 4 Sep", pence -> "£20"). */
export function buildVars(raw: Record<string, unknown>, extra: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...extra };
  for (const [k, v] of Object.entries(raw)) {
    if (v === null || v === undefined) continue;
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
      out[k] = formatDay(v);
      out[`${k}_date`] = formatDay(v);
      out[`${k}_long`] = formatDayLong(v);
      out[`${k}_date_long`] = formatDayLong(v);
    } else if (k.endsWith("_pence") && typeof v === "number") {
      out[k.replace(/_pence$/, "")] = formatPence(v, { compact: true });
    } else if (k === "link" && String(v).startsWith("/")) {
      out[k] = `${extra.app_url ?? ""}${String(v)}`;
    } else {
      out[k] = String(v);
    }
  }
  return out;
}

/**
 * Sends one logical notification on every channel that has an active template,
 * subject to consent (PECR) and channel preferences. Each channel send is
 * recorded once (dedupe key) with a delivery log; a failure on one channel
 * does not affect others, and never touches the business record that caused it.
 */
export async function sendNotification(db: Db, deps: MessagingDeps, task: NotificationTask, dedupeBase: string) {
  const { data: profile } = await db.from("profiles").select("id,full_name,email,phone,deleted_at").eq("id", task.profile_id).maybeSingle();
  if (!profile || profile.deleted_at) return { sent: 0, skipped: "no_profile" };
  const { data: prefs } = await db.from("notification_preferences").select("*").eq("profile_id", profile.id).maybeSingle();
  const { data: templates } = await db.from("notification_templates").select("*").eq("key", task.template).eq("active", true);
  const vars = buildVars(task.vars ?? {}, {
    first_name: firstName(profile.full_name),
    app_url: deps.appUrl,
    portal_url: `${deps.appUrl}${task.template.startsWith("partner_") ? "/operator" : "/account"}`,
    unsubscribe_url: prefs ? `${deps.appUrl}/unsubscribe?token=${prefs.unsubscribe_token}` : `${deps.appUrl}/account/settings`,
  });
  // Staff-written campaign copy is passed in as {{subject}}/{{body}} and may
  // itself use placeholders such as {{first_name}}. Render those first, from
  // the system variables only, so customer-supplied values are never re-parsed.
  for (const k of ["subject", "body"] as const) if (vars[k]) vars[k] = renderTemplate(vars[k], { ...vars, subject: "", body: "" });
  let sent = 0;
  for (const t of templates ?? []) {
    if (task.channels && !task.channels.includes(t.channel)) continue;
    if (t.category !== task.category) continue;
    const address = t.channel === "email" ? profile.email : profile.phone;
    const dedupe = `${dedupeBase}:${t.channel}`;
    const { data: existing } = await db.from("notification_events").select("id,status").eq("dedupe_key", dedupe).maybeSingle();
    if (existing && existing.status !== "failed" && existing.status !== "queued") continue;
    const decision = decideDelivery(t.category, t.channel, prefs as Preferences | null, Boolean(address));
    const body = renderTemplate(t.body, vars);
    const subject = t.subject ? renderTemplate(t.subject, vars) : null;
    const base = {
      template_key: t.key, channel: t.channel, category: t.category, recipient_profile_id: profile.id,
      recipient_address: address ?? "", subject, body, dedupe_key: dedupe, campaign_id: task.campaign_id ?? null,
    };
    const { data: ev, error } = existing
      ? await db.from("notification_events").update({ attempts: 1 }).eq("id", existing.id).select("id,attempts").single()
      : await db.from("notification_events").insert({ ...base, status: "queued" }).select("id,attempts").single();
    if (error || !ev) throw new Error(error?.message ?? "could not record notification");
    if (!decision.send) {
      await db.from("notification_events").update({ status: "suppressed", suppression_reason: decision.reason }).eq("id", ev.id);
      continue;
    }
    const configured = t.channel === "email" ? deps.emailConfigured : deps.smsConfigured;
    if (!configured) {
      await db.from("notification_events").update({ status: "suppressed", suppression_reason: "provider_not_configured" }).eq("id", ev.id);
      await db.from("notification_delivery_logs").insert({ notification_event_id: ev.id, provider: t.channel === "email" ? "email" : "twilio", status: "not_configured" });
      continue;
    }
    try {
      const res = t.channel === "email"
        ? await deps.sendEmail(address!, subject ?? "ROTA", body, {
            headers: t.category === "marketing" && prefs ? { "List-Unsubscribe": `<${deps.appUrl}/api/unsubscribe?token=${prefs.unsubscribe_token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {},
          })
        : await deps.sendSms(address!, body, { whatsapp: t.channel === "whatsapp" });
      await db.from("notification_events").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", ev.id);
      await db.from("notification_delivery_logs").insert({ notification_event_id: ev.id, provider: t.channel === "email" ? "email" : "twilio", provider_message_id: res.id, status: "sent" });
      sent++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await db.from("notification_events").update({ status: "failed", attempts: ev.attempts + 1 }).eq("id", ev.id);
      await db.from("notification_delivery_logs").insert({ notification_event_id: ev.id, provider: t.channel === "email" ? "email" : "twilio", status: "failed", error: msg.slice(0, 500) });
      throw e;
    }
  }
  return { sent };
}
