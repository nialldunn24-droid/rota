import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { csvRow } from "@/lib/domain/reconcile";
import { ukToday } from "@/lib/domain/dates";
import { financeCsvRows, isMonth } from "@/lib/services/finance";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Month's money movements as CSV, for admin and finance staff only. */
export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return new NextResponse("Sign in required", { status: 401 });
  if (!user.roles.some((r) => r === "admin" || r === "finance")) return new NextResponse("Forbidden", { status: 403 });
  const q = req.nextUrl.searchParams.get("month") ?? undefined;
  const month = isMonth(q) ? q : ukToday().slice(0, 7);
  const rows = await financeCsvRows(await createClient(), month);
  const body = "\uFEFF" + rows.map(csvRow).join("\r\n") + "\r\n";
  return new NextResponse(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="rota-finance-${month}.csv"`,
      "cache-control": "private, no-store",
    },
  });
}
