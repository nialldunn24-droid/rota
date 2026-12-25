"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function confirmUnsubscribe(form: FormData) {
  const token = String(form.get("token") ?? "");
  const db = await createClient();
  const { data, error } = await db.rpc("unsubscribe_by_token", { p_token: token });
  redirect(`/unsubscribe?${!error && data ? "done=1" : "invalid=1"}`);
}
