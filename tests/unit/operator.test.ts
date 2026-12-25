import { describe, expect, it } from "vitest";
import { distanceM, tokenFromQr } from "@/lib/operator/capture";
import { isSameOrigin } from "@/lib/http/same-origin";

describe("QR sticker parsing", () => {
  const t = "0123456789abcdef0123456789abcdef";
  it("accepts a bare token or a URL ending in one", () => {
    expect(tokenFromQr(t)).toBe(t);
    expect(tokenFromQr(`https://rota.co.uk/q/${t.toUpperCase()}`)).toBe(t);
    expect(tokenFromQr(`https://rota.co.uk/q/${t}?s=1`)).toBe(t);
  });
  it("rejects anything else", () => {
    expect(tokenFromQr("hello")).toBeNull();
    expect(tokenFromQr(t.slice(1))).toBeNull();
    expect(tokenFromQr(`${t}ff`)).toBeNull();
  });
});

describe("distance", () => {
  it("is about 111 km per degree of latitude", () => {
    expect(Math.round(distanceM({ lat: 54, lng: -1.5 }, { lat: 55, lng: -1.5 }) / 1000)).toBe(111);
    expect(distanceM({ lat: 54.7782, lng: -1.5686 }, { lat: 54.7782, lng: -1.5686 })).toBe(0);
  });
});

describe("same-origin guard for cookie-authenticated JSON endpoints", () => {
  const req = (h: Record<string, string>) => new Request("http://app.test/api/x", { method: "POST", headers: { host: "app.test", ...h } });
  it("allows our own origin", () => expect(isSameOrigin(req({ origin: "http://app.test" }))).toBe(true));
  it("refuses another origin", () => expect(isSameOrigin(req({ origin: "https://evil.test" }))).toBe(false));
  it("refuses cross-site requests without Origin", () => expect(isSameOrigin(req({ "sec-fetch-site": "cross-site" }))).toBe(false));
});
