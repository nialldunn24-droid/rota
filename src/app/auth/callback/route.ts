import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { homeFor, safeNext } from "@/lib/auth/redirects";
import type { Role } from "@/lib/auth/session";

const OTP_TYPES = ["magiclink", "signup", "recovery", "email"] as const;

/** Completes an emailed link (sign-in, confirmation or password reset) and sends the user to the right area. */
export async function GET(req: NextRequest) {
  const url = req.nextUrl;
  const supabase = await createClient();
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash
      ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type: OTP_TYPES.find((t) => t === url.searchParams.get("type")) ?? "magiclink" })
      : { error: new Error("missing code") };
  if (error) return NextResponse.redirect(new URL("/login?error=link", url));
  const { data: { user } } = await supabase.auth.getUser();
  const { data: roles } = await supabase.from("user_roles").select("role").eq("user_id", user!.id);
  const dest = safeNext(url.searchParams.get("next")) ?? homeFor((roles ?? []).map((r) => r.role as Role));
  return NextResponse.redirect(new URL(dest, url));
}
