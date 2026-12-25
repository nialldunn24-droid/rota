import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

/** RFC 8058 one-click unsubscribe (List-Unsubscribe-Post). Token is the only credential; it's 144 bits of randomness. */
export async function POST(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  const { data, error } = await createAdminClient().rpc("unsubscribe_by_token", { p_token: token });
  if (error) return new NextResponse("Error", { status: 500 });
  return new NextResponse(data ? "Unsubscribed" : "Unknown token", { status: data ? 200 : 404 });
}
