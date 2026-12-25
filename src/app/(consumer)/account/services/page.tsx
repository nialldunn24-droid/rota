import { Check } from "lucide-react";
import Link from "next/link";
import { Card, EmptyState, Notice } from "@/components/ui/card";
import { StatusChip } from "@/components/ui/chip";
import { CancelOneOff } from "@/components/portal/controls";
import { requireUser } from "@/lib/auth/session";
import { formatDay } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { getCustomerHome } from "@/lib/services/portal";
import { createClient } from "@/lib/supabase/server";
import { ApproveSheet } from "./approve-sheet";

export const metadata = { title: "Add services" };

const INCLUDES: Record<string, string[]> = {
  "gutter-clearing": ["Front and rear gutters", "Downpipe flow check", "Before and after photos"],
  "driveway-cleaning": ["Pressure wash of driveway and paths", "Weeds removed from joints", "Before and after photos"],
};

export default async function ServicesPage({ searchParams }: { searchParams: Promise<{ product?: string; campaign?: string; error?: string; approved?: string; paid?: string; cancelled?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser("/account/services");
  const home = await getCustomerHome(user.id);
  const sub = home.subscriptions.find((s) => s.status === "active") ?? home.subscriptions[0];
  const db = await createClient();
  const [{ data: products }, { data: orders }] = await Promise.all([
    db.from("service_products").select("id,slug,name,description,season").eq("kind", "one_off").eq("active", true).order("name"),
    db.from("service_orders").select("id,product_id,status,price_pence,scheduled_date,payment_method, service_products(name)").not("status", "in", "(cancelled)").order("created_at", { ascending: false }).limit(10),
  ]);
  const prop = sub?.properties as unknown as { id: string; address_line1: string } | undefined;
  const quotes = prop ? await Promise.all((products ?? []).map(async (p) => {
    const { data } = await db.rpc("one_off_quote", { p_property: prop.id, p_product: p.id });
    return [p.id, (data as unknown as { price_pence: number; scheduled_date: string; payment_method: string; slots_left: number }[] | null)?.[0]] as const;
  })) : [];
  const quoteBy = new Map(quotes);

  return (
    <div className="flex max-w-[1040px] flex-col gap-8">
      <h1 className="text-[36px] font-extrabold text-racing">Add services</h1>
      {sp.error ? <Notice tone="error">{sp.error}</Notice> : null}
      {sp.approved ? <Notice tone="success" title="Booked.">We&apos;ve added it to your next visit and emailed you the details.</Notice> : null}
      {sp.paid ? <Notice tone="success" title="Payment received.">We&apos;ll confirm your booking by email in a moment.</Notice> : null}
      {sp.cancelled ? <Notice tone="info">Payment cancelled. Nothing was booked or charged.</Notice> : null}

      {!prop ? <EmptyState title="Add a bin cleaning plan first">One-off services are for Rota members. <Link href="/book" className="underline">Check availability</Link>.</EmptyState> : (
        <div className="grid gap-6 md:grid-cols-2">
          {(products ?? []).map((p) => {
            const q = quoteBy.get(p.id);
            const booked = (orders ?? []).find((o) => o.product_id === p.id && ["approved", "scheduled", "awaiting_payment"].includes(o.status));
            const highlight = sp.product === p.id;
            const price = q ? formatPence(Number(q.price_pence)) : null;
            const charged = q?.payment_method === "gocardless_mandate" ? "On completion" : "By card, now";
            return (
              <Card key={p.id} className={highlight ? "border-2 border-racing" : undefined}>
                {p.season ? <p className="kicker !text-moss">{p.season}{q && q.slots_left > 0 && q.slots_left <= 10 ? ` · ${q.slots_left} slots left` : ""}</p> : null}
                <h2 className="mt-1 text-[28px] font-extrabold leading-tight text-racing">{p.name}</h2>
                {p.description ? <p className="mt-2 leading-relaxed">{p.description}</p> : null}
                {INCLUDES[p.slug] ? <ul className="mt-4 space-y-2">{INCLUDES[p.slug]!.map((t) => <li key={t} className="flex gap-2"><Check className="size-5 text-moss" aria-hidden />{t}</li>)}</ul> : null}
                {booked ? (
                  <p className="mt-5 rounded-[12px] bg-mist px-4 py-3 font-semibold text-racing">Booked{booked.scheduled_date ? ` for ${formatDay(booked.scheduled_date)}` : ""}. Manage it below.</p>
                ) : q ? (
                  <>
                    <div className="mt-5 flex items-end justify-between gap-4 border-t border-line pt-5">
                      <div><p className="text-sm text-muted">Price</p><p className="font-display text-4xl font-extrabold text-racing">{formatPence(Number(q.price_pence), { compact: true })}</p></div>
                      <div className="text-right"><p className="text-sm text-muted">Next visit to {prop.address_line1.replace(/^\d+[a-z]?\s+/i, "")}</p><p className="font-semibold">{formatDay(q.scheduled_date)}</p></div>
                    </div>
                    <div className="mt-5">
                      <ApproveSheet propertyId={prop.id} productId={p.id} campaignId={highlight ? sp.campaign ?? null : null} name={p.name} priceLabel={price!}
                        where={prop.address_line1} when={formatDay(q.scheduled_date)} charged={charged}
                        approvalText={`I approve ${p.name} at ${prop.address_line1} on ${q.scheduled_date} for ${price}.`}
                        detail={q.payment_method === "gocardless_mandate"
                          ? `${price} will be taken by Direct Debit after the job is done, separately from your monthly plan. Cancel free up to 24 hours before.`
                          : `You'll pay ${price} by card on Stripe's secure page. It's only booked once payment goes through. Cancel up to 24 hours before for a full refund.`} />
                    </div>
                  </>
                ) : <p className="mt-4 text-muted">Not available at your address yet.</p>}
              </Card>
            );
          })}
        </div>
      )}

      {orders?.length ? (
        <section>
          <h2 className="mb-4 text-2xl font-extrabold text-racing">Your one-off bookings</h2>
          <ul className="divide-y divide-line rounded-[16px] border border-line bg-white">
            {orders.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div><p className="font-semibold">{(o.service_products as unknown as { name: string } | null)?.name}</p>
                  <p className="text-sm text-muted">{o.scheduled_date ? formatDay(o.scheduled_date) : ""} · {formatPence(Number(o.price_pence))}</p></div>
                <div className="flex items-center gap-3"><StatusChip status={o.status} />{["approved", "scheduled"].includes(o.status) ? <CancelOneOff orderId={o.id} /> : null}</div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
