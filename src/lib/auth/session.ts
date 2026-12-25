import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Enums } from "@/types/database";

export type Role = Enums<"app_role">;

export interface SessionUser {
  id: string;
  email: string | null;
  roles: Role[];
}

/**
 * The verified user for this request. Uses getUser() (validated by Supabase
 * Auth), never the unverified session cookie, and reads roles from the
 * database rather than from any client-supplied claim.
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  const { data: roles } = await supabase.from("user_roles").select("role").eq("user_id", data.user.id);
  return { id: data.user.id, email: data.user.email ?? null, roles: (roles ?? []).map((r) => r.role) };
});

export async function requireUser(next = "/account"): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  return user;
}

export async function requireRole(role: Role | Role[], next: string): Promise<SessionUser> {
  const user = await requireUser(next);
  const wanted = Array.isArray(role) ? role : [role];
  if (!wanted.some((r) => user.roles.includes(r))) redirect("/login?error=forbidden");
  return user;
}

export class ForbiddenError extends Error {
  constructor() { super("You don't have permission to do that."); }
}

/** For server actions and route handlers: throws instead of redirecting. */
export async function assertRole(role: Role | Role[]): Promise<SessionUser> {
  const user = await getSessionUser();
  const wanted = Array.isArray(role) ? role : [role];
  if (!user || !wanted.some((r) => user.roles.includes(r))) throw new ForbiddenError();
  return user;
}
