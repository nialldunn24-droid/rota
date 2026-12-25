"use server";
import { lookupPostcode } from "@/lib/postcode/postcodes-io";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { BookingError, checkAvailability, joinWaitlist, startCheckout } from "@/lib/services/booking";
import { readFunnel, writeFunnel } from "@/lib/services/funnel-state";
import { findAddresses } from "@/lib/address/provider";
import { addressSchema, binsSchema, detailsSchema, emailSchema, postcodeSchema } from "@/lib/validation/schemas";

const enc = encodeURIComponent;

/** Step 1: re-checks availability on the server and starts the funnel. */
export async function confirmPostcode(form: FormData) {
  const pc = postcodeSchema.safeParse(form.get("postcode"));
  if (!pc.success) redirect(`/book?error=postcode`);
  const av = await checkAvailability(pc.data);
  if (!av.available || !av.sector) redirect(`/book?postcode=${enc(pc.data)}`);
  const prev = await readFunnel();
  await writeFunnel({
    postcode: pc.data, sector: av.sector, firstDate: av.first_date, areaName: av.area_name,
    // Keep details if the visitor is only correcting their postcode.
    details: prev?.details,
  });
  redirect("/book/address");
}

export async function joinWaitlistAction(form: FormData) {
  const pc = postcodeSchema.safeParse(form.get("postcode"));
  const email = emailSchema.safeParse(form.get("email"));
  const operator = form.get("operator") === "1";
  if (!pc.success) redirect(`/book?error=postcode`);
  if (!email.success) redirect(`/book?postcode=${enc(pc.data)}&error=email${operator ? "&operator=1" : ""}`);
  const sector = pc.data.slice(0, -2);
  await joinWaitlist(email.data, pc.data, sector, operator);
  redirect(`/book?postcode=${enc(pc.data)}&joined=${operator ? "operator" : "1"}`);
}

/** Operator interest from /operators. */
export async function registerOperatorInterest(_: { ok: boolean; error?: string }, form: FormData) {
  const pc = postcodeSchema.safeParse(form.get("postcode"));
  const email = emailSchema.safeParse(form.get("email"));
  if (!pc.success) return { ok: false, error: "Enter a full UK postcode, like DH1 4EL" };
  if (!email.success) return { ok: false, error: "Enter a full email address" };
  await joinWaitlist(email.data, pc.data, pc.data.slice(0, -2), true);
  return { ok: true };
}

async function requireFunnel() {
  const s = await readFunnel();
  if (!s) redirect("/book");
  return s;
}

/** Step 2: an address from the lookup (re-fetched server-side, never trusted from the form) or manual entry. */
export async function chooseAddress(form: FormData) {
  const s = await requireFunnel();
  const choice = String(form.get("address") ?? "");
  let address;
  if (choice && choice !== "manual") {
    const { addresses } = await findAddresses(s.postcode);
    const a = addresses.find((x) => x.id === choice);
    if (!a) redirect("/book/address?error=address");
    address = { line1: a.line1, line2: a.line2, town: a.town, uprn: a.uprn, lat: a.lat, lng: a.lng, source: "provider" as const };
  } else {
    const parsed = addressSchema.safeParse({
      line1: form.get("line1"), line2: form.get("line2") ?? undefined, town: form.get("town"), source: "manual",
    });
    if (!parsed.success) redirect(`/book/address?manual=1&error=${enc(parsed.error.issues[0]!.message)}`);
    // Without an address provider, the postcode centroid places the stop for routing.
    const centre = await lookupPostcode(s.postcode);
    address = { ...parsed.data, uprn: null, lat: centre.ok ? centre.info.lat : null, lng: centre.ok ? centre.info.lng : null };
  }
  const day = String(form.get("collection") ?? "unknown");
  const other = Number(form.get("other_day"));
  const collectionDay = day === "unknown" ? null : day === "other" ? (other >= 1 && other <= 7 ? other : null) : Number(day) || null;
  await writeFunnel({ ...s, address, collectionDay, collectionSource: collectionDay ? "customer_confirmed" : "unknown" });
  redirect("/book/bins");
}

export async function chooseBins(form: FormData) {
  const s = await requireFunnel();
  if (!s.address) redirect("/book/address");
  const bins = binsSchema.safeParse(form.get("bins") === "3plus" ? form.get("bins_count") ?? 3 : form.get("bins"));
  if (!bins.success) redirect("/book/bins?error=1");
  await writeFunnel({ ...s, bins: bins.data });
  redirect("/book/plan");
}

export async function saveDetails(form: FormData) {
  const s = await requireFunnel();
  if (!s.address || !s.bins) redirect("/book/bins");
  const parsed = detailsSchema.safeParse({
    fullName: form.get("fullName"), email: form.get("email"), mobile: form.get("mobile"),
    accessNotes: form.get("accessNotes") ?? undefined, marketingConsent: form.get("marketing") === "on",
  });
  if (!parsed.success) {
    const errs = Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message]));
    redirect(`/book/checkout?errors=${enc(JSON.stringify(errs))}`);
  }
  await writeFunnel({ ...s, details: parsed.data });
  redirect("/book/checkout?step=debit");
}

/** Step 6: creates the pending subscription and hands over to GoCardless's hosted, secure mandate page. */
export async function startDirectDebit() {
  const s = await requireFunnel();
  if (!s.address || !s.bins || !s.details) redirect("/book/checkout");
  const user = await getSessionUser();
  let target: string;
  try {
    const r = await startCheckout(s, user?.id ?? null);
    await writeFunnel({ ...s, subscriptionId: r.subscriptionId });
    target = r.redirectUrl;
  } catch (e) {
    const code = e instanceof BookingError ? e.code : "unknown";
    if (!(e instanceof BookingError)) console.error("checkout failed", e);
    target = `/book/checkout?step=debit&error=${enc(code)}`;
  }
  redirect(target);
}
