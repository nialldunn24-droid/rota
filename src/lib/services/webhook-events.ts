import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";

type Db = SupabaseClient<Database>;
export type WebhookProvider = "gocardless" | "stripe" | "stripe_connect" | "twilio";

/**
 * Stores a verified provider event exactly once (unique provider + event id)
 * and runs the handler only if it has not already been processed. Duplicate
 * deliveries are acknowledged without side effects.
 */
export async function handleOnce(
  db: Db, provider: WebhookProvider, event: { id: string; type: string; resourceId?: string | null; payload: unknown },
  handler: () => Promise<string>,
): Promise<{ status: "processed" | "duplicate" | "failed"; result?: string; error?: string }> {
  const { error: insertError } = await db.from("webhook_events").upsert(
    { provider, event_id: event.id, event_type: event.type, resource_id: event.resourceId ?? null, payload: event.payload as Json },
    { onConflict: "provider,event_id", ignoreDuplicates: true },
  );
  if (insertError) throw new Error(insertError.message);
  const { data: row, error } = await db.from("webhook_events").select("id,processed_at,attempts").eq("provider", provider).eq("event_id", event.id).single();
  if (error) throw new Error(error.message);
  if (row.processed_at) return { status: "duplicate" };
  try {
    const result = await handler();
    await db.from("webhook_events").update({ processed_at: new Date().toISOString(), attempts: row.attempts + 1, last_error: null }).eq("id", row.id);
    return { status: "processed", result };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await db.from("webhook_events").update({ attempts: row.attempts + 1, last_error: message.slice(0, 1000) }).eq("id", row.id);
    return { status: "failed", error: message };
  }
}
