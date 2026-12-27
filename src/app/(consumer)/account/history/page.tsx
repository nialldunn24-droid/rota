import { CleanCard, SectionTitle } from "@/components/portal/bits";
import { EmptyState } from "@/components/ui/card";
import { StatusChip } from "@/components/ui/chip";
import { requireUser } from "@/lib/auth/session";
import { formatDay } from "@/lib/domain/dates";
import { getCustomerHome, signPhotos } from "@/lib/services/portal";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Visits" };

export default async function HistoryPage() {
  const user = await requireUser("/account/history");
  const home = await getCustomerHome(user.id);
  const db = await createClient();
  const { data: jobs } = await db.from("jobs")
    .select("id,service_date,status,bin_count,operator_id,completed_at,failure_reason,job_type,request_id, service_products(name), job_proof_photos(storage_path), properties(address_line1)")
    .eq("customer_id", user.id).order("service_date", { ascending: false }).limit(60);
  const all = jobs ?? [];
  const upcoming = all.filter((j) => j.status === "scheduled" || j.status === "in_progress").reverse();
  const past = all.filter((j) => !["scheduled", "in_progress", "cancelled"].includes(j.status));
  const photos = await signPhotos(past.flatMap((j) => (j.job_proof_photos ?? []).slice(0, 1).map((p) => p.storage_path)));
  return (
    <div className="flex max-w-[1040px] flex-col gap-10">
      <h1 className="text-[36px] font-extrabold text-racing">Visits</h1>
      <section>
        <SectionTitle>Coming up</SectionTitle>
        {upcoming.length ? (
          <ul className="divide-y divide-line rounded-[16px] border border-line bg-white">
            {upcoming.map((j) => (
              <li key={j.id} className="flex min-h-16 items-center justify-between gap-4 px-5 py-3">
                <div><p className="font-semibold">{formatDay(j.service_date)}</p>
                  <p className="text-sm text-muted">{j.job_type === "one_off" || j.request_id ? (j.service_products as unknown as { name: string }).name : `${j.bin_count} ${j.bin_count === 1 ? "bin" : "bins"}`}{home.subscriptions.length > 1 ? ` · ${(j.properties as unknown as { address_line1: string } | null)?.address_line1 ?? ""}` : ""}</p></div>
                <StatusChip status={j.status} />
              </li>
            ))}
          </ul>
        ) : <EmptyState title="Nothing booked">Your next visits appear here.</EmptyState>}
      </section>
      <section>
        <SectionTitle>History</SectionTitle>
        {past.length ? (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
            {past.map((c) => <CleanCard key={c.id} c={{ ...c, service: c.job_type === "one_off" || c.request_id ? (c.service_products as unknown as { name: string }).name : undefined, photo: photos.get(c.job_proof_photos?.[0]?.storage_path ?? "") ?? null }} cleaner={c.operator_id ? home.cleaners.get(c.operator_id) : undefined} />)}
          </div>
        ) : <EmptyState title="No visits yet">Photos from completed visits appear here.</EmptyState>}
      </section>
    </div>
  );
}
