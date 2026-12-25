"use server";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { emailSchema } from "@/lib/validation/schemas";
import { safeNext } from "@/lib/auth/redirects";

export type LoginState = { sent: boolean; email?: string; error?: string };

/**
 * Sends a magic link to existing accounts only. The response is identical
 * whether or not the email has an account, so it can't be used to discover
 * who is a customer.
 */
export async function sendMagicLink(_: LoginState, form: FormData): Promise<LoginState> {
  const email = emailSchema.safeParse(form.get("email"));
  if (!email.success) return { sent: false, error: email.error.issues[0]!.message };
  const next = safeNext(String(form.get("next") ?? ""));
  const supabase = await createClient();
  const origin = env().NEXT_PUBLIC_APP_URL || (await headers()).get("origin") || "";
  const { error } = await supabase.auth.signInWithOtp({
    email: email.data,
    options: { shouldCreateUser: false, emailRedirectTo: `${origin}/auth/callback${next ? `?next=${encodeURIComponent(next)}` : ""}` },
  });
  if (error && error.status === 429) return { sent: false, error: "Too many attempts. Please wait a minute and try again." };
  if (error && !/signups not allowed|user not found/i.test(error.message)) console.warn("magic link error", error.message);
  return { sent: true, email: email.data };
}
