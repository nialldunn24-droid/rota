import "server-only";
import { env, isConfigured } from "@/lib/env";
import { normalisePostcode } from "@/lib/domain/postcode";

export interface Address {
  id: string;            // provider id (UDPRN) for selection
  line1: string;
  line2: string | null;
  town: string;
  postcode: string;
  uprn: string | null;
  lat: number | null;
  lng: number | null;
  label: string;
}

/**
 * Residential address lookup via Ideal Postcodes (Royal Mail PAF).
 * Without credentials this returns `configured: false` and the funnel offers
 * manual entry, which is always available anyway ("My address isn't listed").
 */
export async function findAddresses(postcode: string, fetchImpl: typeof fetch = fetch):
  Promise<{ configured: boolean; addresses: Address[]; error?: string }> {
  const pc = normalisePostcode(postcode);
  if (!pc) return { configured: true, addresses: [], error: "invalid_postcode" };
  if (!isConfigured("address")) return { configured: false, addresses: [] };
  try {
    const url = `https://api.ideal-postcodes.co.uk/v1/postcodes/${encodeURIComponent(pc.replace(" ", ""))}?api_key=${encodeURIComponent(env().ADDRESS_PROVIDER_API_KEY!)}`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
    if (res.status === 404) return { configured: true, addresses: [] };
    if (!res.ok) return { configured: true, addresses: [], error: "lookup_failed" };
    const body = (await res.json()) as { result: Array<{ udprn: number; uprn: string; line_1: string; line_2: string; post_town: string; postcode: string; latitude: number; longitude: number }> };
    return {
      configured: true,
      addresses: body.result.map((a) => ({
        id: String(a.udprn),
        line1: a.line_1,
        line2: a.line_2 || null,
        town: titleCase(a.post_town),
        postcode: a.postcode,
        uprn: a.uprn || null,
        lat: a.latitude ?? null,
        lng: a.longitude ?? null,
        label: [a.line_1, a.line_2, titleCase(a.post_town)].filter(Boolean).join(", ") + ` ${a.postcode}`,
      })),
    };
  } catch {
    return { configured: true, addresses: [], error: "lookup_failed" };
  }
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}
