"use client";

/** Downscales a camera photo to a JPEG of at most `max` px on the long edge (~200-500 KB). */
export async function compressPhoto(file: Blob, max = 1600, quality = 0.8): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", quality));
}

export type Fix = { lat: number; lng: number; accuracy: number } | null;

/** Best-effort location. Never blocks completion: resolves null on denial or timeout. */
export function currentPosition(timeoutMs = 8000): Promise<Fix> {
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 },
    );
  });
}

/** Metres between two points (haversine). */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Stickers encode either the bare 32-hex token or a URL ending in it. */
export function tokenFromQr(raw: string): string | null {
  const m = /(?:^|[^0-9a-f])([0-9a-f]{32})(?:[/?#]|$)/i.exec(raw.trim());
  return m ? m[1]!.toLowerCase() : null;
}

type Detector = { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> };
export function qrDetector(): Detector | null {
  const BD = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
  if (!BD) return null;
  try { return new BD({ formats: ["qr_code"] }); } catch { return null; }
}
