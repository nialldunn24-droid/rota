import { Flash, PageHead, Panel, Table, inputCls, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { formatShortDate } from "@/lib/domain/dates";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { setReviewStatus } from "../market-actions";

export const metadata = { title: "Reviews" };
export const dynamic = "force-dynamic";
export default async function AdminReviews({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireRole("admin", "/admin/reviews");
  const sp = await searchParams, rows = await must((await createClient()).from("reviews").select("*, service_products(name), operator_profiles(business_name,display_name)").order("created_at", { ascending: false }).limit(200));
  return (
    <><PageHead title="Reviews" /><Flash ok={sp.ok} error={sp.error} /><Panel><p className="mb-3 text-[15px] text-muted">Only customers with a completed visit can review. Hide one only if it breaks the rules, not because it&apos;s negative.</p>
      <Table head={["Date", "Partner", "Rating", "Comment", "Status", ""]}>{rows.map((r) => { const o = r.operator_profiles as unknown as { business_name: string | null; display_name: string }, hide = r.status === "published"; return <tr key={r.id}><td className={td}>{formatShortDate(r.created_at.slice(0, 10))}</td><td className={td}>{o.business_name ?? o.display_name}<span className="block text-muted">{(r.service_products as unknown as { name: string }).name}</span></td><td className={td}>{r.rating} of 5</td><td className={`${td} max-w-96 whitespace-pre-line`}>{r.comment ?? "–"}</td><td className={td}><StatusChip status={r.status} /></td><td className={td}><form action={setReviewStatus} className="flex gap-2"><input type="hidden" name="review" value={r.id} /><input type="hidden" name="status" value={hide ? "hidden" : "published"} /><input name="reason" required aria-label="Reason" placeholder="Reason" className={`${inputCls} w-36`} /><button className="min-h-11 font-semibold text-racing underline">{hide ? "Hide" : "Publish"}</button></form></td></tr>; })}</Table></Panel></>
  );
}
