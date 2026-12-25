import Link from "next/link";
import { btnPrimary, btnSecondary, inputCls } from "@/components/admin/ui";
import { isoToLondonLocal } from "@/lib/domain/dates";
import type { AudienceFilters } from "@/lib/services/campaigns";
import type { Tables } from "@/types/database";
import { saveCampaign } from "../actions";

export interface CampaignFormProps {
  campaign?: Tables<"campaigns"> | null;
  products: { id: string; name: string }[];
  routes: { id: string; name: string }[];
}

/** Draft editor. Saved through admin_save_campaign, which only edits drafts. */
export function CampaignForm({ campaign, products, routes }: CampaignFormProps) {
  const f = (campaign?.filters ?? {}) as unknown as Partial<AudienceFilters>;
  const label = "grid gap-1 text-sm font-medium";
  return (
    <form action={saveCampaign} className="grid gap-4">
      {campaign ? <input type="hidden" name="id" value={campaign.id} /> : null}
      <label className={label}>Name<input name="name" required maxLength={120} defaultValue={campaign?.name ?? ""} className={inputCls} placeholder="Spring driveway clean" /></label>
      <fieldset className="grid gap-3 rounded-[12px] border border-line p-4">
        <legend className="px-1 text-sm font-semibold">Audience: active subscribers</legend>
        <label className={label}>Postcode districts<input name="districts" defaultValue={(f.districts ?? []).join(", ")} className={inputCls} placeholder="DH1, DH7 (blank for all)" /></label>
        {routes.length ? (
          <div className="grid gap-1 text-sm font-medium">Routes (none ticked = all)
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {routes.map((r) => <label key={r.id} className="flex min-h-11 items-center gap-2 font-normal"><input type="checkbox" name="routes" value={r.id} defaultChecked={(f.routeTemplateIds ?? []).includes(r.id)} className="size-5 accent-[#0E3B2E]" />{r.name}</label>)}
            </div>
          </div>
        ) : null}
        <label className={label}>Only households with at most this many bins<input name="max_bins" type="number" min={1} max={6} defaultValue={f.maxBins ?? ""} className={`${inputCls} w-32`} placeholder="Any" /></label>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={label}>Offer (customers who already ordered it are left out)
          <select name="product" defaultValue={campaign?.offer_product_id ?? ""} className={inputCls}>
            <option value="">No product: announcement only</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className={label}>Offer price (£, optional)<input name="offer_price" inputMode="decimal" defaultValue={campaign?.offer_price_pence != null ? (campaign.offer_price_pence / 100).toFixed(2) : ""} className={inputCls} placeholder="Uses the area price if blank" /></label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={label}>Channel
          <select name="channel" defaultValue={campaign?.channel ?? "email"} className={inputCls}><option value="email">Email</option><option value="sms">SMS</option></select>
        </label>
        <label className={label}>Send at (UK time, blank = when launched)<input type="datetime-local" name="scheduled_at" defaultValue={campaign?.scheduled_at ? isoToLondonLocal(campaign.scheduled_at) : ""} className={inputCls} /></label>
      </div>
      <label className={label}>Email subject<input name="subject" maxLength={150} defaultValue={campaign?.subject ?? ""} className={inputCls} placeholder="Make your drive look new again" /></label>
      <label className={label}>Message
        <textarea name="body" required rows={5} maxLength={1200} defaultValue={campaign?.body ?? ""} className={`${inputCls} py-2`} placeholder="Hi {{first_name}}, …" />
        <span className="text-xs font-normal text-muted">You can use {"{{first_name}}"}. An opt-out link is always added, and offers get a one-tap approval link. Only customers who opted in to offers receive this.</span>
      </label>
      <div className="flex flex-wrap gap-3">
        <button className={btnPrimary}>Save draft</button>
        {campaign ? <Link href={`/admin/campaigns/${campaign.id}`} className={btnSecondary}>Discard changes</Link> : <Link href="/admin/campaigns" className={btnSecondary}>Cancel</Link>}
      </div>
    </form>
  );
}
