import Link from "next/link";
import { Flash, PageHead, Panel, Table, Tabs, btnSecondary, inputCls, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { addDays, formatDay, formatTime, isISODate, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { signPhotos } from "@/lib/services/portal";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { adminCancelOrder, moveJob } from "../actions";

export const metadata = { title: "Jobs" };
export const dynamic = "force-dynamic";
const STATUSES = ["all", "scheduled", "in_progress", "completed", "failed", "skipped", "cancelled"] as const;

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; status?: string; ok?: string; error?: string }> }) {
  await requireRole("admin", "/admin/jobs");
  const sp = await searchParams;
  const today = ukToday();
  const status = (STATUSES as readonly string[]).includes(sp.status ?? "") ? sp.status! : "all";
  const from = sp.from && isISODate(sp.from) ? sp.from : status === "failed" ? addDays(today, -14) : today;
  const to = sp.to && isISODate(sp.to) ? sp.to : status === "failed" ? today : addDays(from, 6);
  const db = await createClient();
  let q = db.from("jobs").select("id,service_date,status,job_type,bin_count,gross_value_pence,completed_at,completion_method,failure_reason,customer_id,operator_id,request_id,service_order_id, properties(address_line1,postcode), operator_profiles(display_name), service_products(name), job_proof_photos(storage_path)")
    .gte("service_date", from).lte("service_date", to).order("service_date").order("created_at").limit(300);
  if (status !== "all") q = q.eq("status", status as "scheduled");
  const jobs = await must(q);
  const names = jobs.length ? await must(db.from("profiles").select("id,full_name").in("id", [...new Set(jobs.map((j) => j.customer_id))])) : [];
  const nameBy = new Map(names.map((n) => [n.id, n.full_name]));
  const photos = await signPhotos(jobs.flatMap((j) => (j.job_proof_photos as { storage_path: string }[]).slice(0, 1).map((p) => p.storage_path)));
  const qs = (o: Record<string, string>) => `/admin/jobs?${new URLSearchParams({ from, to, status, ...o })}`;
  const backTo = qs({});
  return (
    <>
      <PageHead title="Visits" kicker={`${formatDay(from)} to ${formatDay(to)} · ${jobs.length} visits`} actions={
        <form action="/admin/jobs" className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="status" value={status} />
          <input type="date" name="from" defaultValue={from} aria-label="From" className={inputCls} />
          <input type="date" name="to" defaultValue={to} aria-label="To" className={inputCls} />
          <button className={btnSecondary}>Show</button>
        </form>} />
      <Tabs items={STATUSES.map((s) => ({ href: qs({ status: s }), label: s === "all" ? "All" : s.replace("_", " "), active: s === status }))} />
      <Flash ok={sp.ok} error={sp.error} />
      <Panel>
        <Table head={["Date", "Address", "Service", "Customer", "Partner", "Value", "Status", "Proof", ""]} empty="No jobs match.">
          {jobs.map((j) => {
            const p = j.properties as unknown as { address_line1: string; postcode: string } | null;
            const photo = photos.get((j.job_proof_photos as { storage_path: string }[])[0]?.storage_path ?? "");
            return (
              <tr key={j.id}>
                <td className={`${td} whitespace-nowrap`}>{formatDay(j.service_date)}</td>
                <td className={td}>{p?.address_line1}<br /><span className="text-xs text-muted">{p?.postcode}</span></td>
                <td className={td}>{j.job_type === "one_off" || j.request_id ? (j.service_products as unknown as { name: string } | null)?.name : `${j.bin_count} bin${j.bin_count === 1 ? "" : "s"}`}</td>
                <td className={td}><Link className="hover:underline" href={`/admin/customers/${j.customer_id}`}>{nameBy.get(j.customer_id) ?? "–"}</Link></td>
                <td className={td}>{(j.operator_profiles as unknown as { display_name: string } | null)?.display_name ?? <span className="text-error">None</span>}</td>
                <td className={td}>{formatPence(Number(j.gross_value_pence))}</td>
                <td className={td}><StatusChip status={j.status} />{j.completed_at ? <span className="block text-xs text-muted">{formatTime(j.completed_at)} · {j.completion_method}</span> : null}{j.failure_reason ? <span className="block text-xs text-error">{j.failure_reason}</span> : null}</td>
                <td className={td}>{photo ? <a href={photo} target="_blank" rel="noopener" className="font-semibold text-racing underline">Photo</a> : j.completion_method === "qr" ? "QR scan" : "–"}</td>
                <td className={`${td} min-w-[220px]`}>
                  {j.status === "scheduled" || j.status === "failed" ? (
                    <details>
                      <summary className="cursor-pointer text-sm font-semibold text-racing">Move…</summary>
                      <form action={moveJob} className="mt-2 flex flex-col gap-1.5">
                        <input type="hidden" name="job" value={j.id} /><input type="hidden" name="back" value={backTo} />
                        <input type="date" name="date" required min={today} defaultValue={addDays(today, 1)} aria-label="New date" className={`${inputCls} min-h-9 text-sm`} />
                        <input name="reason" required placeholder="Reason" aria-label="Reason" className={`${inputCls} min-h-9 text-sm`} />
                        <button className="self-start text-sm font-semibold text-racing underline">Move and notify customer</button>
                      </form>
                    </details>
                  ) : null}
                  {j.request_id ? <Link className="mt-1 inline-block text-sm font-semibold underline" href={`/admin/bookings/${j.request_id}`}>Booking</Link> : j.job_type === "one_off" && j.status === "scheduled" && j.service_order_id ? (
                    <form action={adminCancelOrder} className="mt-1"><input type="hidden" name="order" value={j.service_order_id} /><input type="hidden" name="back" value={backTo} /><button className="text-sm font-semibold text-error underline">Cancel one-off</button></form>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </Table>
      </Panel>
    </>
  );
}
