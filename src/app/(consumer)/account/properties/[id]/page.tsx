import Link from "next/link";
import { notFound } from "next/navigation";
import { PropertyForm, type HomeDetails } from "@/components/portal/booking-controls";
import { requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/schemas";

export const metadata = { title: "Home details" };

export default async function PropertyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser(`/account/properties/${id}`);
  let home: HomeDetails = {};
  if (id !== "new") {
    if (!uuidSchema.safeParse(id).success) notFound();
    const { data } = await (await createClient()).from("properties").select("id,label,address_line1,address_line2,town,postcode,property_type,bedrooms,notes,property_access_instructions(instructions,gate_code,hazards)")
      .eq("id", id).eq("customer_id", user.id).is("deleted_at", null).maybeSingle();
    if (!data) notFound();
    const { property_access_instructions: access, ...rest } = data;
    home = { ...rest, ...(access as unknown as object | null) };
  }
  return (
    <div className="flex max-w-[760px] flex-col gap-6">
      <div><Link href="/account/properties" className="inline-flex min-h-11 items-center font-semibold text-moss underline">My homes</Link><h1 className="text-[36px] font-extrabold text-racing">{home.id ? home.label || home.address_line1 : "Add a home"}</h1></div>
      <PropertyForm home={home} />
    </div>
  );
}
