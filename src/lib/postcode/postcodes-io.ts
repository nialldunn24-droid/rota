import "server-only";
import { normalisePostcode } from "@/lib/domain/postcode";

export interface PostcodeInfo {
  postcode: string;
  lat: number | null;
  lng: number | null;
  adminDistrict: string | null;
}

export type PostcodeLookup =
  | { ok: true; info: PostcodeInfo }
  | { ok: false; reason: "invalid" | "not_found" | "unavailable" };

/**
 * Validates a UK postcode against Postcodes.io and returns its centroid.
 * Postcodes.io does NOT provide residential addresses; see lib/address.
 * If the service is unreachable we fall back to format validation so the
 * funnel keeps working, and say so in the result.
 */
export async function lookupPostcode(input: string, fetchImpl: typeof fetch = fetch): Promise<PostcodeLookup> {
  const pc = normalisePostcode(input);
  if (!pc) return { ok: false, reason: "invalid" };
  try {
    const res = await fetchImpl(`https://api.postcodes.io/postcodes/${encodeURIComponent(pc)}`, {
      signal: AbortSignal.timeout(4000),
      next: { revalidate: 86400 },
    } as RequestInit);
    if (res.status === 404) return { ok: false, reason: "not_found" };
    if (!res.ok) return { ok: false, reason: "unavailable" };
    const body = (await res.json()) as { result?: { postcode: string; latitude: number | null; longitude: number | null; admin_district: string | null } };
    if (!body.result) return { ok: false, reason: "not_found" };
    return {
      ok: true,
      info: { postcode: body.result.postcode, lat: body.result.latitude, lng: body.result.longitude, adminDistrict: body.result.admin_district },
    };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
