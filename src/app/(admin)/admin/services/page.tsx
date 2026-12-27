import Link from "next/link";
import { Flash, PageHead, Panel, Table, Tick, areaCls, btnPrimary, btnSecondary, inputCls, lab, td } from "@/components/admin/ui";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { saveCategory, setCategoryRequirements } from "../market-actions";

export const metadata = { title: "Services" };
export const dynamic = "force-dynamic";
const ICONS = ["home", "leaf", "sparkles", "wrench", "grid"];
type Cat = { id: string; name: string; description: string | null; icon: string; sort_order: number; active: boolean };

function CategoryForm({ c }: { c?: Cat }) {
  return (
    <form action={saveCategory} className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="id" value={c?.id ?? ""} />
      <label className={lab}>Name<input name="name" required defaultValue={c?.name} className={inputCls} /></label>
      <span className="grid grid-cols-2 gap-3"><label className={lab}>Icon<select name="icon" defaultValue={c?.icon ?? "home"} className={inputCls}>{[...new Set([...(c ? [c.icon] : []), ...ICONS])].map((i) => <option key={i}>{i}</option>)}</select></label><label className={lab}>Order<input name="sort_order" type="number" defaultValue={c?.sort_order ?? 100} className={inputCls} /></label></span>
      <label className={`${lab} sm:col-span-2`}>Description<textarea name="description" maxLength={600} defaultValue={c?.description ?? ""} className={areaCls} /></label>
      <Tick name="active" label="Show to customers" checked={c?.active ?? true} />
      <div><button className={c ? btnSecondary : btnPrimary}>{c ? "Save category" : "Add category"}</button></div>
    </form>
  );
}

export default async function AdminServices({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireRole("admin", "/admin/services");
  const db = await createClient(), sp = await searchParams;
  const [categories, products, supply, reqs, catReqs, rules, settings] = await Promise.all([
    must(db.from("service_categories").select("*").order("sort_order")), must(db.from("service_products").select("id,category_id,name,active,booking_type,pricing_source,distribution,sort_order").order("sort_order")),
    must(db.from("partner_services").select("product_id,status")), must(db.from("verification_requirements").select("key,label,applies_to_all").order("sort_order")), must(db.from("category_requirements").select("*")),
    must(db.from("commission_rules").select("product_id,commission_bps,effective_from,effective_to").is("operator_id", null)), must(db.from("platform_settings").select("commission_bps").single()),
  ]);
  const today = new Date().toISOString().slice(0, 10), rate = (id: string) => rules.find((r) => r.product_id === id && r.effective_from <= today && (!r.effective_to || r.effective_to > today))?.commission_bps;
  return (
    <>
      <PageHead title="Services" actions={<Link href="/admin/services/new" className={btnPrimary}>Add service</Link>} />
      <Flash ok={sp.ok} error={sp.error} />
      {categories.map((c) => (
        <Panel key={c.id} title={`${c.name}${c.active ? "" : " (hidden)"}`}>
          <Table head={["Service", "Status", "Booked as", "Price set by", "Requests go to", "Commission", "Partners"]} empty="No services in this category.">
            {products.filter((p) => p.category_id === c.id).map((p) => (
              <tr key={p.id}><td className={td}><Link className="font-semibold text-racing hover:underline" href={`/admin/services/${p.id}`}>{p.name}</Link></td>
                <td className={td}>{p.active ? <span className="font-semibold text-success">Live</span> : <span className="text-muted">Off</span>}</td><td className={td}>{{ one_off: "One-off", recurring: "Regular", both: "Either" }[p.booking_type]}</td>
                <td className={td}>{p.pricing_source === "platform" ? "ROTA" : "Partners"}</td><td className={td}>{{ first_to_accept: "First to accept", sequential: "One at a time", manual: "Assigned by us" }[p.distribution]}</td>
                <td className={td}>{(rate(p.id) ?? settings.commission_bps) / 100}%{rate(p.id) === undefined ? <span className="text-muted"> default</span> : null}</td><td className={td}>{supply.filter((s) => s.product_id === p.id && s.status === "approved").length}</td></tr>
            ))}
          </Table>
          <details className="mt-3 border-t border-line pt-3"><summary className="min-h-8 cursor-pointer font-semibold text-racing">Edit category and partner requirements</summary>
            <div className="mt-3 grid gap-6 lg:grid-cols-2"><CategoryForm c={c} />
              <form action={setCategoryRequirements}><input type="hidden" name="category" value={c.id} /><fieldset><legend className="text-sm font-semibold">Partners must also show</legend>
                {reqs.map((r) => r.applies_to_all ? <p key={r.key} className="flex min-h-9 items-center text-[15px] text-muted">{r.label}: always needed</p> : <label key={r.key} className="flex min-h-11 items-center gap-2.5 text-[15px]"><input type="checkbox" name="keys" value={r.key} defaultChecked={catReqs.some((x) => x.category_id === c.id && x.requirement_key === r.key)} className="size-5 accent-[#0E3B2E]" />{r.label}</label>)}</fieldset>
                <button className={`${btnSecondary} mt-2`}>Save requirements</button></form></div></details>
        </Panel>
      ))}
      <Panel title="Add a category"><CategoryForm /></Panel>
    </>
  );
}
