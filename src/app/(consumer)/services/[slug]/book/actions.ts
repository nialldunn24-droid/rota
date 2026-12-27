"use server";
import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getSessionUser, requireUser } from "@/lib/auth/session";
import { bookingError } from "@/lib/domain/booking-errors";
import { isISODate } from "@/lib/domain/dates";
import type { Quote } from "@/lib/domain/services";
import { getService, locate, quote, serviceDates } from "@/lib/services/catalogue";
import { createClient } from "@/lib/supabase/server";
import { ukMobileSchema } from "@/lib/validation/schemas";

const answers = z.record(z.string().max(60), z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(300)).max(20)]));
const date = z.string().refine(isISODate).nullable();
const priceInput = z.object({ slug: z.string().max(80), postcode: z.string().max(10), answers, frequencyId: z.string().uuid().nullable(), date });

async function context(slug: string, postcode: string) {
  const [service, place] = await Promise.all([getService(slug), locate(postcode)]);
  return service && place.ok ? { service, place } : null;
}

/** Live price for the current answers. Reads only public pricing, so it needs no account. */
export async function priceNow(input: z.input<typeof priceInput>): Promise<{ quote?: Quote; error?: string }> {
  const d = priceInput.safeParse(input);
  const c = d.success ? await context(d.data.slug, d.data.postcode) : null;
  if (!d.success || !c) return { error: "Check your answers and try again." };
  try {
    return { quote: await quote({ productId: c.service.id, postcode: c.place.postcode, lat: c.place.lat, lng: c.place.lng, answers: d.data.answers, frequencyId: d.data.frequencyId, date: d.data.date }) };
  } catch (e) {
    return { error: bookingError(e instanceof Error ? e.message : "") };
  }
}

const datesInput = z.object({ slug: z.string().max(80), postcode: z.string().max(10), recurring: z.boolean(), operatorId: z.string().uuid().nullable() });
export async function datesFor(input: z.input<typeof datesInput>): Promise<string[]> {
  const d = datesInput.safeParse(input);
  const c = d.success ? await context(d.data.slug, d.data.postcode) : null;
  if (!d.success || !c) return [];
  return serviceDates({ productId: c.service.id, postcode: c.place.postcode, lat: c.place.lat, lng: c.place.lng, recurring: d.data.recurring, operatorId: d.data.operatorId });
}

/** Stores one photo in the customer's own private folder and returns its path. */
export async function uploadBookingPhoto(form: FormData): Promise<{ path?: string; error?: string }> {
  const user = await getSessionUser();
  if (!user) return { error: "Please log in again." };
  const file = form.get("photo");
  if (!(file instanceof File) || !file.size) return { error: "Choose a photo." };
  const ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[file.type];
  if (!ext) return { error: "Use a JPEG, PNG or WebP photo." };
  if (file.size > 8 * 1024 * 1024) return { error: "That photo is too large." };
  const path = `${user.id}/${randomUUID()}.${ext}`;
  const { error } = await (await createClient()).storage.from("booking-photos").upload(path, file, { contentType: file.type });
  if (error) { console.error("booking photo upload failed", error.message); return { error: "That photo didn't upload. Try again." }; }
  return { path };
}

const bookInput = z.object({
  slug: z.string().max(80), postcode: z.string().max(10), answers, frequencyId: z.string().uuid().nullable(), date: z.string().refine(isISODate),
  operatorId: z.string().uuid().nullable(), expectedPence: z.number().int().positive(), approvalText: z.string().min(10).max(500), phone: z.string().max(30).optional(),
  propertyId: z.string().uuid().nullable(),
  address: z.object({ address_line1: z.string().trim().min(3, "Enter the first line of your address").max(200), address_line2: z.string().trim().max(200).optional(), town: z.string().trim().min(2, "Enter your town").max(100), instructions: z.string().trim().max(1000).optional() }).nullable(),
});
export type BookInput = z.input<typeof bookInput>;

/** Books. The database works the price out again and refuses if it differs from what the customer approved. */
export async function book(input: BookInput): Promise<{ error: string; code?: string }> {
  const user = await requireUser();
  const d = bookInput.safeParse(input);
  if (!d.success) return { error: d.error.issues[0]?.message ?? "Check your details and try again." };
  const b = d.data, c = await context(b.slug, b.postcode);
  if (!c) return { error: "This service isn't available any more." };
  const db = await createClient();
  if (b.phone !== undefined) {
    const phone = ukMobileSchema.safeParse(b.phone);
    if (!phone.success) return { error: phone.error.issues[0]!.message };
    const { error } = await db.from("profiles").update({ phone: phone.data }).eq("id", user.id);
    if (error) return { error: "We couldn't save your mobile number." };
  }
  let property = b.propertyId;
  if (!property) {
    if (!b.address) return { error: "Choose the address." };
    const r = await db.rpc("save_property", { p_id: null as unknown as string, p: { ...b.address, postcode: c.place.postcode, lat: c.place.lat, lng: c.place.lng } });
    if (r.error) return { error: bookingError(r.error.message) };
    property = r.data;
  }
  const { data, error } = await db.rpc("create_booking", {
    p_property: property, p_product: c.service.id, p_frequency: b.frequencyId as string, p_date: b.date, p_answers: b.answers as never,
    p_operator: b.operatorId as string, p_expected_price: b.expectedPence, p_approval_text: b.approvalText,
  });
  if (error || !data) return { error: bookingError(error?.message ?? ""), code: /^[a-z_]+/.exec(error?.message ?? "")?.[0] };
  redirect(`/account/bookings/${data.id}?new=1`);
}
