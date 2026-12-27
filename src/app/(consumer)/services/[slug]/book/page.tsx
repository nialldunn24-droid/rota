import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { getService, servicesAt } from "@/lib/services/catalogue";
import { createClient } from "@/lib/supabase/server";
import { BookingWizard, type SavedHome } from "./wizard";

export const metadata = { title: "Book", robots: { index: false } };

export default async function BookServicePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ postcode?: string }> }) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const [service, at, user] = await Promise.all([getService(slug), servicesAt(sp.postcode ?? ""), getSessionUser()]);
  const here = service && at.ok ? at.services.get(service.id) : null;
  if (!service || !at.ok || !here) redirect(`/services/${slug}${sp.postcode ? `?postcode=${encodeURIComponent(sp.postcode)}` : ""}`);
  if (here.mode === "route") redirect(`/book?postcode=${encodeURIComponent(at.postcode)}`);
  let homes: SavedHome[] = [], phone: string | null = null;
  if (user) {
    const db = await createClient();
    const [h, p] = await Promise.all([
      db.from("properties").select("id,label,address_line1,town").eq("customer_id", user.id).eq("postcode", at.postcode).is("deleted_at", null).order("created_at"),
      db.from("profiles").select("phone").eq("id", user.id).single(),
    ]);
    homes = h.data ?? []; phone = p.data?.phone ?? null;
  }
  return <BookingWizard service={{ id: service.id, slug: service.slug, name: service.name, bookingType: service.booking_type, unit: service.unit_label, included: service.included_units, frequencies: service.frequencies, questions: service.questions }}
    postcode={at.postcode} signedIn={Boolean(user)} hasPhone={Boolean(phone)} homes={homes} />;
}
