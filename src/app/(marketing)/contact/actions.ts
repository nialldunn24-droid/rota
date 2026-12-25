"use server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailSchema } from "@/lib/validation/schemas";
import { getSessionUser } from "@/lib/auth/session";
import { isConfigured } from "@/lib/env";
import { sendEmail } from "@/lib/email/client";
import { renderTemplate } from "@/lib/domain/templates";

const schema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(120),
  email: emailSchema,
  postcode: z.string().trim().max(10).optional(),
  topic: z.enum(["booking", "my_cleans", "payments", "operator", "other"]),
  message: z.string().trim().min(5, "Tell us a little more").max(4000),
  website: z.string().max(0).optional(), // honeypot: must stay empty
});

export type ContactState = { ok: boolean; errors?: Record<string, string>; message?: string };

export async function submitContact(_: ContactState, form: FormData): Promise<ContactState> {
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) {
    if (parsed.error.issues.some((i) => i.path[0] === "website")) return { ok: true };
    return { ok: false, errors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])) };
  }
  const { website: _hp, ...d } = parsed.data;
  void _hp;
  const user = await getSessionUser();
  const db = createAdminClient();
  const { error } = await db.from("support_requests").insert({ ...d, postcode: d.postcode || null, profile_id: user?.id ?? null });
  if (error) return { ok: false, message: "We couldn't send your message. Please try again or email us." };
  if (isConfigured("email")) {
    const [{ data: s }, { data: t }] = await Promise.all([
      db.from("platform_settings").select("support_email").single(),
      db.from("notification_templates").select("subject,body").eq("key", "support_request").eq("channel", "email").maybeSingle(),
    ]);
    if (s?.support_email && t) {
      const vars = { ...d, postcode: d.postcode ?? "" };
      await sendEmail(s.support_email, renderTemplate(t.subject ?? "Enquiry", vars), renderTemplate(t.body, vars)).catch(() => undefined);
    }
  }
  return { ok: true };
}
