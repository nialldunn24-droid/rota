import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Campaign offer link. Records the first click on this recipient's message
 * and sends them to the one-tap approval in their portal (which still needs
 * them to be signed in as that customer). Unknown ids just go to the portal.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const portal = new URL("/account/services", req.nextUrl.origin);
  if (!UUID.test(id)) return NextResponse.redirect(portal, 303);
  const db = createAdminClient();
  const { data: msg } = await db.from("campaign_messages").select("id,campaign_id,clicked_at, campaigns(offer_product_id)").eq("id", id).maybeSingle();
  if (msg) {
    if (!msg.clicked_at) await db.from("campaign_messages").update({ clicked_at: new Date().toISOString() }).eq("id", msg.id).is("clicked_at", null);
    const product = (msg.campaigns as unknown as { offer_product_id: string | null } | null)?.offer_product_id;
    if (product) portal.searchParams.set("product", product);
    portal.searchParams.set("campaign", msg.campaign_id);
  }
  return NextResponse.redirect(portal, 303);
}
