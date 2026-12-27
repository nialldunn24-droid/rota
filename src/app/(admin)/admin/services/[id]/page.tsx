import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash, PageHead, Panel, Tick, areaCls, btnDanger, btnPrimary, btnSecondary, inputCls, lab } from "@/components/admin/ui";
import { requireRole } from "@/lib/auth/session";
import { formatShortDate, ukToday } from "@/lib/domain/dates";
import type { Question } from "@/lib/domain/services";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { uuidSchema } from "@/lib/validation/schemas";
import { saveFrequency, saveQuestion, saveService, setCommission, setServiceActive, setServicePrice, setServiceRequirements } from "../../market-actions";

export const metadata = { title: "Service" };
export const dynamic = "force-dynamic";
const pounds = (p: number | null | undefined) => (p == null ? "" : (Number(p) / 100).toFixed(2));
const KINDS = [["text", "Short text"], ["textarea", "Long text"], ["number", "Number"], ["select", "Pick one"], ["multiselect", "Pick several"], ["boolean", "Yes or no"], ["photo", "Photos"]];

function QuestionForm({ product, q }: { product: string; q?: Question & { id: string; active: boolean; sort_order: number } }) {
  const opts = (q?.options ?? []).map((o) => `${o.label}${o.price_bps ? ` = ${o.price_bps / 100}%` : ""}`).join("\n");
  return (
    <form action={saveQuestion} className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="product" value={product} /><input type="hidden" name="id" value={q?.id ?? ""} />
      <label className={lab}>Question<input name="label" required maxLength={160} defaultValue={q?.label} className={inputCls} /></label>
      <label className={lab}>Help text<input name="help" maxLength={300} defaultValue={q?.help ?? ""} className={inputCls} /></label>
      <label className={lab}>Answer type<select name="kind" defaultValue={q?.kind ?? "select"} className={inputCls}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <span className="grid grid-cols-3 gap-3"><label className={lab}>Lowest<input name="min_value" inputMode="numeric" defaultValue={q?.min_value ?? ""} className={inputCls} /></label><label className={lab}>Highest<input name="max_value" inputMode="numeric" defaultValue={q?.max_value ?? ""} className={inputCls} /></label><label className={lab}>Order<input name="sort_order" type="number" defaultValue={q?.sort_order ?? 100} className={inputCls} /></label></span>
      <label className={`${lab} sm:col-span-2`}>Options, one per line<textarea name="options" defaultValue={opts} className={areaCls} /><span className="font-normal text-muted">Add a percentage to change the price, such as &quot;Large = 130%&quot;.</span></label>
      <div className="flex flex-wrap gap-x-5 sm:col-span-2"><Tick name="required" label="Must be answered" checked={q?.required ?? true} /><Tick name="quantity" label="Number multiplies the unit price" checked={q?.price_role === "quantity"} />{q ? <Tick name="active" label="In use" checked={q.active} /> : null}</div>
      <div><button className={q ? btnSecondary : btnPrimary}>{q ? "Save question" : "Add question"}</button></div>
    </form>
  );
}

export default async function AdminService({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  await requireRole("admin", "/admin/services");
  const isNew = id === "new";
  if (!isNew && !uuidSchema.safeParse(id).success) notFound();
  const db = await createClient(), today = ukToday();
  const categories = await must(db.from("service_categories").select("id,name").order("sort_order"));
  const p = isNew ? null : await must(db.from("service_products").select("*").eq("id", id).maybeSingle());
  if (!isNew && !p) notFound();
  const form = (
    <form action={saveService} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={p?.id ?? ""} />
      <label className={lab}>Name<input name="name" required defaultValue={p?.name} className={inputCls} /></label>
      <label className={lab}>Category<select name="category_id" required defaultValue={p?.category_id ?? ""} className={inputCls}><option value="">Choose</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label className={`${lab} sm:col-span-2`}>One-line summary<input name="short_description" maxLength={160} defaultValue={p?.short_description ?? ""} className={inputCls} /></label>
      <label className={`${lab} sm:col-span-2`}>Description<textarea name="description" defaultValue={p?.description ?? ""} className={areaCls} /></label>
      <label className={lab}>Included, one per line<textarea name="includes" defaultValue={p?.includes.join("\n")} className={areaCls} /></label>
      <label className={lab}>Not included, one per line<textarea name="excludes" defaultValue={p?.excludes.join("\n")} className={areaCls} /></label>
      <label className={lab}>Booked as<select name="booking_type" defaultValue={p?.booking_type ?? "one_off"} className={inputCls}><option value="one_off">One-off only</option><option value="recurring">Regular only</option><option value="both">Customer chooses</option></select></label>
      <label className={lab}>Price set by<select name="pricing_source" defaultValue={p?.pricing_source ?? "partner"} className={inputCls}><option value="partner">Each partner</option><option value="platform">ROTA, one price</option></select></label>
      <label className={lab}>Charged per (blank for a fixed price)<input name="unit_label" placeholder="hour, room, window" defaultValue={p?.unit_label ?? ""} className={inputCls} /></label>
      <label className={lab}>Units included in the base price<input name="included_units" inputMode="numeric" defaultValue={p?.included_units ?? 1} className={inputCls} /></label>
      <label className={lab}>Requests go to<select name="distribution" defaultValue={p?.distribution ?? "first_to_accept"} className={inputCls}><option value="first_to_accept">All suitable partners, first to accept</option><option value="sequential">One partner at a time</option><option value="manual">Us, to assign</option></select></label>
      <label className={lab}>Hours to answer a request<input name="offer_expiry_hours" inputMode="numeric" defaultValue={p?.offer_expiry_hours ?? 24} className={inputCls} /></label>
      <label className={lab}>Notice needed, in days (blank for default)<input name="lead_days" inputMode="numeric" defaultValue={p?.lead_days ?? ""} className={inputCls} /></label>
      <label className={lab}>Free changes until, hours before (blank for default)<input name="cancel_cutoff_hours" inputMode="numeric" defaultValue={p?.cancel_cutoff_hours ?? ""} className={inputCls} /></label>
      <label className={lab}>Image (path or https address)<input name="image_url" defaultValue={p?.image_url ?? ""} className={inputCls} /></label>
      <label className={lab}>Order<input name="sort_order" inputMode="numeric" defaultValue={p?.sort_order ?? 100} className={inputCls} /></label>
      <Tick name="requires_photo" label="Partner must add a completion photo" checked={p?.requires_photo ?? true} /><Tick name="featured" label="Show in popular services" checked={p?.featured} />
      <div><button className={btnPrimary}>{p ? "Save service" : "Create service"}</button></div>
    </form>
  );
  const crumb = <Link href="/admin/services" className="underline">Services</Link>;
  if (!p) return <><PageHead kicker={crumb} title="Add a service" /><Flash error={sp.error} /><Panel>{form}</Panel></>;

  const [frequencies, questions, prices, reqs, mine, rules, settings] = await Promise.all([
    must(db.from("service_frequencies").select("*").eq("product_id", id).order("interval_days")), must(db.from("service_questions").select("*").eq("product_id", id).order("sort_order")),
    must(db.from("pricing_rules").select("one_off_price_pence,unit_price_pence,effective_from,effective_to").eq("product_id", id).not("one_off_price_pence", "is", null).is("min_bins", null).order("effective_from", { ascending: false })),
    must(db.from("verification_requirements").select("key,label,applies_to_all").order("sort_order")), must(db.from("product_requirements").select("requirement_key").eq("product_id", id)),
    must(db.from("commission_rules").select("*, operator_profiles(business_name,display_name)").eq("product_id", id).order("effective_from", { ascending: false })), must(db.from("platform_settings").select("commission_bps").single()),
  ]);
  const price = prices.find((x) => x.effective_from <= today && (!x.effective_to || x.effective_to > today));
  return (
    <>
      <PageHead kicker={crumb} title={p.name} actions={<><span className={p.active ? "font-semibold text-success" : "text-muted"}>{p.active ? "Live" : "Off"}</span><form action={setServiceActive}><input type="hidden" name="product" value={id} /><input type="hidden" name="active" value={String(!p.active)} /><button className={p.active ? btnDanger : btnPrimary}>{p.active ? "Turn off" : "Turn on"}</button></form></>} />
      <Flash ok={sp.ok} error={sp.error} />
      {p.fulfilment === "route" ? <p className="rounded-[12px] bg-mist px-4 py-3">Where a bin round serves the postcode, customers get the round at its monthly price (set in <Link className="font-semibold underline" href="/admin/settings">Settings</Link>). Everywhere else, this service works like the others.</p> : null}
      <Panel title="Details">{form}</Panel>
      <div className="grid items-start gap-5 xl:grid-cols-2">
        {p.pricing_source === "platform" ? <Panel title="ROTA price"><form action={setServicePrice} className="flex flex-wrap items-end gap-3"><input type="hidden" name="product" value={id} /><label className={lab}>Base (£)<input name="base" inputMode="decimal" required defaultValue={pounds(price?.one_off_price_pence)} className={`${inputCls} w-32`} /></label>{p.unit_label ? <label className={lab}>Each extra {p.unit_label} (£)<input name="unit" inputMode="decimal" defaultValue={pounds(price?.unit_price_pence)} className={`${inputCls} w-32`} /></label> : null}<button className={btnSecondary}>Save price</button></form></Panel> : null}
        <Panel title="Commission">
          <p className="mb-3 text-[15px] text-muted">Default is {settings.commission_bps / 100}%. A rate for one partner beats a rate for the service. Leave blank to go back to the default.</p>
          <form action={setCommission} className="flex flex-wrap items-end gap-3"><input type="hidden" name="product" value={id} /><input type="hidden" name="back" value={`/admin/services/${id}`} /><label className={lab}>Rate (%)<input name="percent" inputMode="decimal" className={`${inputCls} w-24`} /></label><label className={lab}>From<input name="from" type="date" min={today} defaultValue={today} className={inputCls} /></label><label className={lab}>Note<input name="note" className={inputCls} /></label><button className={btnSecondary}>Save rate</button></form>
          {rules.length ? <ul className="mt-3 divide-y divide-line text-[15px]">{rules.map((r) => { const o = r.operator_profiles as unknown as { business_name: string | null; display_name: string } | null; return <li key={r.id} className="py-2"><b>{r.commission_bps / 100}%</b> {o ? `for ${o.business_name ?? o.display_name}` : "for everyone"}, from {formatShortDate(r.effective_from)}{r.effective_to ? ` to ${formatShortDate(r.effective_to)}` : ""}{r.note ? ` (${r.note})` : ""}</li>; })}</ul> : null}
        </Panel>
        {p.booking_type !== "one_off" ? (
          <Panel title="How often"><ul className="flex flex-col gap-3">{[...frequencies, null].map((f) => <li key={f?.id ?? "new"}><form action={saveFrequency} className="flex flex-wrap items-end gap-3"><input type="hidden" name="product" value={id} /><label className={lab}>Name<input name="label" required defaultValue={f?.label} placeholder="Every 6 weeks" className={`${inputCls} w-40`} /></label><label className={lab}>Days between<input name="interval" required inputMode="numeric" readOnly={Boolean(f)} defaultValue={f?.interval_days} className={`${inputCls} w-24`} /></label><label className={lab}>Price (%)<input name="percent" required inputMode="decimal" defaultValue={(f?.price_bps ?? 10000) / 100} className={`${inputCls} w-24`} /></label><Tick name="active" label="On" checked={f?.active ?? true} /><button className={btnSecondary}>{f ? "Save" : "Add"}</button></form></li>)}</ul></Panel>
        ) : null}
        <Panel title="Extra partner requirements"><form action={setServiceRequirements}><input type="hidden" name="product" value={id} /><p className="text-[15px] text-muted">On top of the category&apos;s requirements.</p>{reqs.filter((r) => !r.applies_to_all).map((r) => <label key={r.key} className="flex min-h-11 items-center gap-2.5 text-[15px]"><input type="checkbox" name="keys" value={r.key} defaultChecked={mine.some((x) => x.requirement_key === r.key)} className="size-5 accent-[#0E3B2E]" />{r.label}</label>)}<button className={`${btnSecondary} mt-2`}>Save requirements</button></form></Panel>
      </div>
      <Panel title="Booking questions">
        <ul className="divide-y divide-line">{questions.map((q) => <li key={q.id}><details><summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3"><span className={q.active ? "font-semibold" : "text-muted line-through"}>{q.label}</span><span className="text-sm text-muted">{KINDS.find(([k]) => k === q.kind)?.[1]}{q.required ? ", required" : ""}{q.price_role !== "none" ? ", affects price" : ""}</span></summary><div className="py-4"><QuestionForm product={id} q={q as unknown as Question & { id: string; active: boolean; sort_order: number }} /></div></details></li>)}</ul>
        <details className="mt-3 border-t border-line pt-3"><summary className="min-h-11 cursor-pointer font-semibold text-racing">Add a question</summary><div className="pt-3"><QuestionForm product={id} /></div></details>
      </Panel>
    </>
  );
}
