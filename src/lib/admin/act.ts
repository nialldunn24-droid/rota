import "server-only";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { parsePounds } from "@/lib/domain/money";
import { assertRole, ForbiddenError, type Role } from "@/lib/auth/session";

/** Plain-English versions of database errors raised by admin RPCs. */
export function friendlyDbError(message: string): string {
  const m = message.replace(/^(ERROR:\s*)/, "");
  if (/forbidden/.test(m)) return "You don't have permission to do that.";
  if (/vetting_incomplete/.test(m)) return m.includes("still needs") ? m.replace(/^.*?still needs/, "This service still needs").replace(/_/g, " ").split("\n")[0]! : "Verify identity and right to work before approving.";
  if (/coverage_not_confirmed/.test(m)) return "An approved partner must confirm coverage of this area before it can open.";
  if (/duplicate key/.test(m)) return "That already exists.";
  if (/violates check constraint/.test(m)) return "That value isn't allowed.";
  return m.split("\n")[0]!.replace(/^[a-z_]+: /, (s) => (s.includes(" ") ? s : "")).slice(0, 200);
}

/**
 * Runs an admin mutation: checks the role server-side, then redirects back
 * with a success or error message. `fn` returns an error message or null.
 */
export async function adminAct(opts: { role?: Role | Role[]; back: string; ok: string; revalidate?: string[] }, fn: () => Promise<string | null | void>) {
  let error: string | null | void = null;
  try {
    await assertRole(opts.role ?? "admin");
    error = await fn();
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
    error = e instanceof ForbiddenError ? e.message : e instanceof Error ? friendlyDbError(e.message) : "Something went wrong.";
  }
  for (const p of opts.revalidate ?? [opts.back.split("?")[0]!]) revalidatePath(p);
  const sep = opts.back.includes("?") ? "&" : "?";
  redirect(`${opts.back}${sep}${error ? `error=${encodeURIComponent(error)}` : `ok=${encodeURIComponent(opts.ok)}`}`);
}

export const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
export const num = (f: FormData, k: string) => { const v = Number(str(f, k)); return Number.isFinite(v) ? v : NaN; };
/** "12.50" -> 1250 pence (integer arithmetic); NaN when blank or invalid. */
export const pence = (f: FormData, k: string) => { try { return parsePounds(str(f, k)); } catch { return NaN; } };
