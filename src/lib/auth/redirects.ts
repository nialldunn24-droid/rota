import type { Role } from "./session";

/** Only same-site relative paths are allowed as post-login destinations (no open redirects). */
export function safeNext(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  return next;
}

export function homeFor(roles: Role[]): string {
  if (roles.includes("admin") || roles.includes("finance")) return "/admin";
  if (roles.includes("operator")) return "/operator";
  return "/account";
}
