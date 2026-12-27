"use server";
import { joinWaitlist } from "@/lib/services/booking";
import { getService } from "@/lib/services/catalogue";
import { emailSchema, postcodeSchema } from "@/lib/validation/schemas";

export type WaitlistState = { ok: boolean; error?: string; email?: string };

/** Interest in a service at a postcode nobody covers yet. `service` is a slug, or blank for "anything". */
export async function notifyMe(_: WaitlistState, form: FormData): Promise<WaitlistState> {
  const pc = postcodeSchema.safeParse(form.get("postcode"));
  const typed = String(form.get("email") ?? ""), email = emailSchema.safeParse(typed);
  if (!pc.success) return { ok: false, email: typed, error: pc.error.issues[0]!.message };
  if (!email.success) return { ok: false, email: typed, error: email.error.issues[0]!.message };
  const slug = String(form.get("service") ?? "");
  const service = slug ? await getService(slug) : null;
  if (slug && !service) return { ok: false, email: typed, error: "Choose a service from the list" };
  await joinWaitlist(email.data, pc.data, pc.data.slice(0, -2), false, service?.id ?? null);
  return { ok: true };
}
