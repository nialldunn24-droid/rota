"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { homeFor, safeNext } from "@/lib/auth/redirects";
import type { Role } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { emailSchema } from "@/lib/validation/schemas";

export type AuthState = { sent?: "link" | "confirm" | "reset"; email?: string; error?: string; name?: string };
const TOO_MANY = "Too many attempts. Please wait a minute and try again.";
const passwordSchema = z.string().min(10, "Use at least 10 characters").max(72, "Use 72 characters or fewer");

const callback = (next: string | null) => `${env().NEXT_PUBLIC_APP_URL}/auth/callback${next ? `?next=${encodeURIComponent(next)}` : ""}`;

/**
 * One form, two ways in: a password, or an emailed link. Neither answer reveals
 * whether an email address has an account.
 */
export async function signIn(_: AuthState, form: FormData): Promise<AuthState> {
  const typed = String(form.get("email") ?? "");
  const email = emailSchema.safeParse(typed);
  if (!email.success) return { email: typed, error: email.error.issues[0]!.message };
  const next = safeNext(String(form.get("next") ?? ""));
  const supabase = await createClient();
  if (form.get("intent") === "link") {
    const { error } = await supabase.auth.signInWithOtp({ email: email.data, options: { shouldCreateUser: false, emailRedirectTo: callback(next) } });
    if (error?.status === 429) return { email: email.data, error: TOO_MANY };
    if (error && !/signups not allowed|user not found/i.test(error.message)) console.warn("magic link error", error.message);
    return { sent: "link", email: email.data };
  }
  const password = String(form.get("password") ?? "");
  if (!password) return { email: email.data, error: "Enter your password, or ask for a sign-in link instead." };
  const { data, error } = await supabase.auth.signInWithPassword({ email: email.data, password });
  if (error || !data.user) return { email: email.data, error: error?.status === 429 ? TOO_MANY : "That email and password don't match. Try again, or use a sign-in link." };
  const { data: roles } = await supabase.from("user_roles").select("role").eq("user_id", data.user.id);
  redirect(next ?? homeFor((roles ?? []).map((r) => r.role as Role)));
}

export async function register(_: AuthState, form: FormData): Promise<AuthState> {
  const name = String(form.get("fullName") ?? "").trim(), typed = String(form.get("email") ?? "");
  const keep = { email: typed, name };
  if (name.length < 2 || name.length > 120) return { ...keep, error: "Enter your full name" };
  const email = emailSchema.safeParse(typed);
  if (!email.success) return { ...keep, error: email.error.issues[0]!.message };
  const password = passwordSchema.safeParse(form.get("password"));
  if (!password.success) return { ...keep, error: password.error.issues[0]!.message };
  if (form.get("terms") !== "on") return { ...keep, error: "Please accept the terms to create an account" };
  const next = safeNext(String(form.get("next") ?? "")) ?? "/account";
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({ email: email.data, password: password.data, options: { data: { full_name: name }, emailRedirectTo: callback(next) } });
  if (error) {
    if (error.status === 429) return { ...keep, error: TOO_MANY };
    if (error.code === "weak_password") return { ...keep, error: "That password is too easy to guess. Try a longer one." };
    // An address that is already registered gets the same answer as a new one.
    if (error.code !== "user_already_exists") {
      console.error("sign up failed", error.message);
      return { ...keep, error: "We couldn't create your account. Please try again." };
    }
  }
  if (data.session) redirect(next);
  return { sent: "confirm", email: email.data };
}

export async function requestReset(_: AuthState, form: FormData): Promise<AuthState> {
  const email = emailSchema.safeParse(form.get("email"));
  if (!email.success) return { email: String(form.get("email") ?? ""), error: email.error.issues[0]!.message };
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email.data, { redirectTo: callback("/reset-password") });
  if (error?.status === 429) return { email: email.data, error: TOO_MANY };
  if (error) console.warn("password reset error", error.message);
  return { sent: "reset", email: email.data };
}

/** Sets a password for the signed-in person: after a reset link, or from settings. */
export async function setPassword(_: AuthState, form: FormData): Promise<AuthState> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "That link has expired. Ask for a new one." };
  const password = passwordSchema.safeParse(form.get("password"));
  if (!password.success) return { error: password.error.issues[0]!.message };
  if (password.data !== form.get("confirm")) return { error: "The two passwords don't match" };
  const { error } = await supabase.auth.updateUser({ password: password.data });
  if (error) return { error: error.code === "same_password" ? "Choose a password you haven't used before." : error.code === "weak_password" ? "That password is too easy to guess. Try a longer one." : "We couldn't save that. Ask for a new link and try again." };
  const { data: roles } = await supabase.from("user_roles").select("role").eq("user_id", user.id);
  redirect(homeFor((roles ?? []).map((r) => r.role as Role)));
}
