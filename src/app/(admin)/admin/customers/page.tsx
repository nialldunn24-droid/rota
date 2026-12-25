import Link from "next/link";
import { PageHead, Panel, Table, btnSecondary, inputCls, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { formatShortDate } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";

export const metadata = { title: "Customers" };
export const dynamic = "force-dynamic";

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireRole("admin", "/admin/customers");
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 80);
  const db = await createClient();
  // Customers are profiles with a customer profile. Search by name, email or postcode.
  let ids: string[] | null = null;
  if (q) {
    const like = `%${q.replace(/[%_,()]/g, " ")}%`;
    const [byProfile, byPostcode] = await Promise.all([
      must(db.from("profiles").select("id").or(`full_name.ilike.${like},email.ilike.${like},phone.ilike.${like}`).limit(200)),
      must(db.from("properties").select("customer_id").ilike("postcode", like).limit(200)),
    ]);
    ids = [...new Set([...byProfile.map((p) => p.id), ...byPostcode.map((p) => p.customer_id)])];
  }
  let cq = db.from("customer_profiles").select("user_id,created_at, profiles(full_name,email,phone,deleted_at)").order("created_at", { ascending: false }).limit(100);
  if (ids) cq = cq.in("user_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
  const customers = await must(cq);
  const subs = customers.length ? await must(db.from("subscriptions").select("customer_id,status,monthly_price_pence, properties(postcode)").in("customer_id", customers.map((c) => c.user_id)).neq("status", "cancelled")) : [];
  return (
    <>
      <PageHead title="Customers" actions={
        <form action="/admin/customers" className="flex gap-2" role="search">
          <label className="sr-only" htmlFor="q">Search customers</label>
          <input id="q" name="q" defaultValue={q} placeholder="Name, email, phone or postcode" className={`${inputCls} w-72`} />
          <button className={btnSecondary}>Search</button>
        </form>} />
      <Panel>
        <Table head={["Name", "Email", "Phone", "Postcode", "Plan", "Joined"]} empty={q ? "No customers match." : "No customers yet."}>
          {customers.map((c) => {
            const p = c.profiles as unknown as { full_name: string; email: string | null; phone: string | null; deleted_at: string | null } | null;
            const s = subs.filter((x) => x.customer_id === c.user_id);
            return (
              <tr key={c.user_id}>
                <td className={td}><Link href={`/admin/customers/${c.user_id}`} className="font-semibold text-racing hover:underline">{p?.full_name || "(no name)"}</Link>{p?.deleted_at ? <span className="ml-1 text-xs text-error">closed</span> : null}</td>
                <td className={td}>{p?.email}</td><td className={td}>{p?.phone}</td>
                <td className={td}>{[...new Set(s.map((x) => (x.properties as unknown as { postcode: string } | null)?.postcode))].join(", ") || "–"}</td>
                <td className={td}>{s.length ? s.map((x, i) => <span key={i} className="mr-1 inline-flex items-center gap-1"><StatusChip status={x.status} /> {formatPence(Number(x.monthly_price_pence))}</span>) : <span className="text-muted">None</span>}</td>
                <td className={td}>{formatShortDate(c.created_at.slice(0, 10))}</td>
              </tr>
            );
          })}
        </Table>
      </Panel>
    </>
  );
}
