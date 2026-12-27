import Link from "next/link";
import { RemoveProperty } from "@/components/portal/booking-controls";
import { buttonVariants } from "@/components/ui/button";
import { Card, EmptyState, Notice } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { getPlans } from "@/lib/services/bookings";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";

export const metadata = { title: "My homes" };

export default async function PropertiesPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const user = await requireUser("/account/properties");
  const db = await createClient();
  const [homes, plans, sp] = await Promise.all([
    must(db.from("properties").select("id,label,address_line1,address_line2,town,postcode,property_access_instructions(instructions)").eq("customer_id", user.id).is("deleted_at", null).order("created_at")), getPlans(user.id), searchParams]);
  return (
    <div className="flex max-w-[860px] flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-[36px] font-extrabold text-racing">My homes</h1><Link href="/account/properties/new" className={buttonVariants({ size: "sm", className: "min-h-11" })}>Add a home</Link></div>
      {sp.saved ? <Notice tone="success">Home saved.</Notice> : null}
      {homes.length ? homes.map((h) => {
        const access = h.property_access_instructions as unknown as { instructions: string | null } | null, here = plans.filter((p) => p.address === (h.label || h.address_line1));
        return (
          <Card key={h.id}>
            <h2 className="text-2xl font-extrabold text-racing">{h.label || h.address_line1}</h2>
            <p className="text-muted">{[h.label ? h.address_line1 : null, h.address_line2, h.town, h.postcode].filter(Boolean).join(", ")}</p>
            <p className="mt-3">{here.length ? `${here.map((p) => p.name).join(", ")}` : "No regular services here."}</p>
            <p className="mt-1 text-[15px] text-muted">{access?.instructions || "No access instructions yet."}</p>
            <div className="mt-4 flex flex-wrap gap-2"><Link href={`/account/properties/${h.id}`} className={buttonVariants({ variant: "secondary", size: "sm", className: "min-h-11" })}>Edit</Link><Link href={`/services?postcode=${encodeURIComponent(h.postcode)}`} className={buttonVariants({ variant: "soft", size: "sm", className: "min-h-11" })}>Services here</Link>{here.length ? null : <RemoveProperty id={h.id} name={h.label || h.address_line1} />}</div>
          </Card>
        );
      }) : <EmptyState title="No homes yet" action={<Link href="/account/properties/new" className={buttonVariants()}>Add a home</Link>}>Add a home to book faster. You can have more than one.</EmptyState>}
    </div>
  );
}
