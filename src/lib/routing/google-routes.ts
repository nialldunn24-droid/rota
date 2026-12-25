import "server-only";
import { env, isConfigured } from "@/lib/env";

export interface LatLng { lat: number; lng: number }
export interface RouteEstimate { durationMinutes: number; distanceMeters: number; source: "google" | "estimate" }

const SERVICE_MINUTES_PER_STOP = 6;

/** Straight-line distance in metres. */
export function haversine(a: LatLng, b: LatLng): number {
  const R = 6371000, toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Fallback when Google Routes is not configured: 25 km/h urban speed, 1.3 road factor. */
export function estimateRoute(stops: LatLng[]): RouteEstimate {
  let d = 0;
  for (let i = 1; i < stops.length; i++) d += haversine(stops[i - 1]!, stops[i]!) * 1.3;
  return { durationMinutes: Math.round(d / (25000 / 60) + stops.length * SERVICE_MINUTES_PER_STOP), distanceMeters: Math.round(d), source: "estimate" };
}

/**
 * Drive time for an ordered list of stops using the Google Routes API
 * (computeRoutes). Stops are kept in the given (street-sorted) order.
 */
export async function computeRouteEstimate(stops: LatLng[], fetchImpl: typeof fetch = fetch): Promise<RouteEstimate> {
  if (stops.length < 2 || !isConfigured("googleRoutes")) return estimateRoute(stops);
  const key = env().GOOGLE_ROUTES_API_KEY ?? env().GOOGLE_MAPS_API_KEY!;
  const toWp = (p: LatLng) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
  let durationS = 0, distance = 0;
  // computeRoutes allows up to 25 intermediates: chunk long routes.
  for (let i = 0; i < stops.length - 1; i += 26) {
    const chunk = stops.slice(i, i + 27);
    const res = await fetchImpl("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "routes.duration,routes.distanceMeters" },
      body: JSON.stringify({ origin: toWp(chunk[0]!), destination: toWp(chunk[chunk.length - 1]!), intermediates: chunk.slice(1, -1).map(toWp), travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE" }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return estimateRoute(stops);
    const body = (await res.json()) as { routes?: { duration: string; distanceMeters: number }[] };
    const r = body.routes?.[0];
    if (!r) return estimateRoute(stops);
    durationS += Number.parseInt(r.duration, 10);
    distance += r.distanceMeters;
  }
  return { durationMinutes: Math.round(durationS / 60 + stops.length * SERVICE_MINUTES_PER_STOP), distanceMeters: distance, source: "google" };
}
