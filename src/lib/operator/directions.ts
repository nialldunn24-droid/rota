/** Opens turn-by-turn directions in the phone's maps app. */
export function directionsUrl(s: { lat: number | null; lng: number | null; address: string; postcode: string }) {
  const dest = s.lat != null && s.lng != null ? `${s.lat},${s.lng}` : `${s.address}, ${s.postcode}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=driving`;
}
