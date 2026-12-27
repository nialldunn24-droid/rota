import { NextResponse } from "next/server";
import { formatShortDate } from "@/lib/domain/dates";
import { receiptPdf } from "@/lib/pdf/receipt";
import { createClient } from "@/lib/supabase/server";

/** Receipt PDF. Read through the caller's own session, so RLS only returns their payments. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse("Not found", { status: 404 });
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.redirect(new URL(`/login?next=/account/payments`, _.url));
  const { data: p } = await db.from("payment_transactions")
    .select("id,provider,amount_pence,status,charge_date,confirmed_at,created_at,description, refunds(amount_pence,status), subscriptions(properties(address_line1,address_line2,town,postcode)), service_orders(properties(address_line1,address_line2,town,postcode))")
    .eq("id", id).maybeSingle();
  if (!p || !["paid_out", "confirmed", "refunded"].includes(p.status)) return new NextResponse("Not found", { status: 404 });
  const [{ data: profile }, { data: settings }] = await Promise.all([
    db.from("profiles").select("full_name").eq("id", user.id).single(),
    db.from("platform_settings").select("support_email").single(),
  ]);
  type Prop = { address_line1: string; address_line2: string | null; town: string | null; postcode: string };
  const prop = ((p.subscriptions as unknown as { properties: Prop } | null)?.properties ?? (p.service_orders as unknown as { properties: Prop } | null)?.properties) ?? null;
  const refunded = ((p.refunds ?? []) as { amount_pence: number; status: string }[]).filter((r) => r.status === "succeeded").reduce((s, r) => s + Number(r.amount_pence), 0);
  const pdf = receiptPdf({
    reference: p.id.slice(0, 8).toUpperCase(),
    issuedOn: formatShortDate(new Date().toISOString().slice(0, 10)),
    customerName: profile?.full_name || "ROTA customer",
    address: prop ? [prop.address_line1, prop.address_line2, prop.town, prop.postcode].filter(Boolean) as string[] : [],
    description: p.description ?? "ROTA service",
    amountPence: Number(p.amount_pence),
    paidOn: p.charge_date ? formatShortDate(p.charge_date) : p.confirmed_at ? formatShortDate(p.confirmed_at.slice(0, 10)) : null,
    method: p.provider === "gocardless" ? "Direct Debit" : "card",
    status: p.status === "refunded" ? "refunded" : "paid",
    refundedPence: refunded,
    supportEmail: settings?.support_email ?? "",
  });
  return new NextResponse(Buffer.from(pdf), {
    headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="rota-receipt-${p.id.slice(0, 8)}.pdf"`, "cache-control": "private, no-store" },
  });
}
