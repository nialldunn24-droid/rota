import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash, Kpi, PageHead, Panel, Table, btnPrimary, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { formatPence } from "@/lib/domain/money";
import { firstName, renderTemplate } from "@/lib/domain/templates";
import { buildAudience, type AudienceFilters } from "@/lib/services/campaigns";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { launchCampaignAction } from "../actions";
import { EXCLUSION_LABELS, campaignStats } from "../data";
import { CampaignForm } from "../form";

export const metadata = { title: "Campaign" };
export const dynamic = "force-dynamic";

const when = (iso: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(new Date(iso));

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id } = await params;
  await requireRole("admin", `/admin/campaigns/${id}`);
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await createClient();
  const c = await must(db.from("campaigns").select("*").eq("id", id).maybeSingle());
  if (!c) notFound();
  const draft = c.status === "draft";
  const filters = c.filters as unknown as AudienceFilters;

  const [products, routes, product] = await Promise.all([
    must(db.from("service_products").select("id,name").eq("active", true).eq("kind", "one_off").order("name")),
    must(db.from("route_templates").select("id,name").eq("active", true).order("name")),
    c.offer_product_id ? must(db.from("service_products").select("name").eq("id", c.offer_product_id).maybeSingle()) : null,
  ]);

  // Drafts: estimate from live data now. Launched: show the frozen audience.
  let eligible = 0;
  let reasons: [string, number][] = [];
  let sampleName = "there";
  if (draft) {
    // Admin checked above; the audience query reads routing fields that are not granted to client roles.
    const audience = await buildAudience(createAdminClient(), filters, c.channel);
    eligible = audience.filter((a) => a.eligible).length;
    const counts = new Map<string, number>();
    for (const a of audience) if (a.reason) counts.set(a.reason, (counts.get(a.reason) ?? 0) + 1);
    reasons = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const first = audience.find((a) => a.eligible);
    if (first) sampleName = firstName((await must(db.from("profiles").select("full_name").eq("id", first.profileId).single())).full_name);
  } else {
    const aud = await must(db.from("campaign_audiences").select("excluded_reason").eq("campaign_id", id));
    eligible = aud.filter((a) => !a.excluded_reason).length;
    const counts = new Map<string, number>();
    for (const a of aud) if (a.excluded_reason) counts.set(a.excluded_reason, (counts.get(a.excluded_reason) ?? 0) + 1);
    reasons = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }
  const stats = (await campaignStats(db, [id])).get(id)!;
  const excludedTotal = reasons.reduce((s, [, n]) => s + n, 0);
  const vars = { first_name: sampleName, unsubscribe_url: "https://…/unsubscribe" };
  const offerLine = c.offer_product_id ? (c.channel === "email" ? "\n\nSee the offer and approve it in one tap: https://…/c/…" : " https://…/c/…") : "";
  const body = renderTemplate(c.channel === "email" ? `${c.body}${offerLine}\n\nYou are receiving this because you opted in to Rota offers. Unsubscribe: {{unsubscribe_url}}` : `${c.body}${offerLine} Opt out: {{unsubscribe_url}}`, vars);

  return (
    <>
      <PageHead kicker={<Link href="/admin/campaigns" className="hover:underline">Campaigns</Link>} title={c.name} actions={<StatusChip status={c.status} />} />
      <Flash ok={sp.ok} error={sp.error} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={draft ? "Estimated audience" : "Audience"} value={`${eligible.toLocaleString("en-GB")}`} note="households" />
        <Kpi label="Excluded" value={excludedTotal.toLocaleString("en-GB")} note="consent, payment or already ordered" tone={excludedTotal ? "warn" : "muted"} />
        <Kpi label="Clicked" value={draft ? "n/a" : String(stats.clicked)} note={draft ? undefined : `${stats.delivered} delivered, ${stats.failed} failed`} />
        <Kpi label="Orders" value={draft ? "n/a" : String(stats.orders)} note={draft ? undefined : formatPence(stats.revenue)} tone={stats.orders ? "good" : "muted"} />
      </div>
      <div className="grid gap-5 xl:grid-cols-[1.3fr_1fr]">
        <Panel title={draft ? "Edit draft" : "Details"}>
          {draft ? <CampaignForm campaign={c} products={products} routes={routes} /> : (
            <dl className="grid gap-2 text-sm sm:grid-cols-[160px_1fr]">
              <dt className="text-muted">Channel</dt><dd>{c.channel === "sms" ? "SMS" : "Email"}</dd>
              <dt className="text-muted">Offer</dt><dd>{product?.name ?? "None"}{c.offer_price_pence != null ? ` at ${formatPence(c.offer_price_pence)}` : ""}</dd>
              <dt className="text-muted">Districts</dt><dd>{filters.districts?.length ? filters.districts.join(", ") : "All"}</dd>
              <dt className="text-muted">Routes</dt><dd>{filters.routeTemplateIds?.length ? routes.filter((r) => filters.routeTemplateIds.includes(r.id)).map((r) => r.name).join(", ") : "All"}</dd>
              <dt className="text-muted">Bins</dt><dd>{filters.maxBins ? `At most ${filters.maxBins}` : "Any"}</dd>
              <dt className="text-muted">Sent</dt><dd>{c.sent_at ? when(c.sent_at) : "–"}</dd>
            </dl>
          )}
        </Panel>
        <div className="grid content-start gap-5">
          <Panel title={c.channel === "sms" ? "SMS preview" : "Email preview"}>
            {c.channel === "email" && c.subject ? <p className="mb-2 font-semibold">{renderTemplate(c.subject, vars)}</p> : null}
            <p className="whitespace-pre-line rounded-[12px] bg-chalk p-4 text-sm">{body}</p>
            <p className="mt-2 text-xs text-muted">Shown with {sampleName === "there" ? "a sample name" : `${sampleName}'s first name`}. Links are personal to each recipient.</p>
          </Panel>
          <Panel title="Excluded and why">
            <Table head={["Reason", "Households"]} empty="Nobody excluded." className="[&_table]:min-w-0">
              {reasons.map(([r, n]) => <tr key={r}><td className={td}>{EXCLUSION_LABELS[r] ?? r.replace(/_/g, " ")}</td><td className={td}>{n}</td></tr>)}
            </Table>
          </Panel>
          {draft ? (
            <Panel title={c.scheduled_at ? "Schedule send" : "Send now"}>
              <form action={launchCampaignAction} className="grid gap-3 text-sm">
                <input type="hidden" name="id" value={c.id} />
                <p>{c.scheduled_at ? `Messages will be queued now and sent at ${when(c.scheduled_at)}.` : "Messages will be sent within a few minutes."} Consent is checked again for every recipient at send time.</p>
                <label className="flex min-h-11 items-center gap-2 font-medium"><input type="checkbox" name="confirm" value="yes" required className="size-5 accent-[#0E3B2E]" /> Send to {eligible.toLocaleString("en-GB")} household{eligible === 1 ? "" : "s"}</label>
                <div><button className={btnPrimary} disabled={!eligible}>{c.scheduled_at ? "Schedule send" : "Launch campaign"}</button></div>
              </form>
            </Panel>
          ) : null}
        </div>
      </div>
    </>
  );
}
