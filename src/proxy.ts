import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy-session";

const PROTECTED = ["/account", "/operator", "/admin"];

/**
 * Refreshes the session and sends signed-out visitors to /login. This is a
 * convenience redirect only: every protected page, action and route handler
 * also checks the user and their role on the server.
 */
export async function proxy(request: NextRequest) {
  const { response, userId } = await updateSession(request);
  const path = request.nextUrl.pathname;
  if (!userId && PROTECTED.some((p) => path === p || path.startsWith(`${p}/`))) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(path)}`;
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|api/webhooks|favicon.ico|icons/|manifest.webmanifest|operator.webmanifest|sw.js).*)"],
};
