import { describe, expect, it } from "vitest";
import { decideDelivery, type Preferences } from "@/lib/domain/consent";
import { renderTemplate, firstName } from "@/lib/domain/templates";
import { normalisePostcode, postcodeDistrict, postcodeSector } from "@/lib/domain/postcode";
import { buildVars } from "@/lib/services/notifications";

const prefs: Preferences = { transactional_sms: true, transactional_email: true, whatsapp_opt_in: false, marketing_email: false,
  marketing_sms: false, marketing_consent_at: null, unsubscribed_at: null };

describe("PECR consent decisions", () => {
  it("sends service messages without marketing consent", () => {
    expect(decideDelivery("transactional", "sms", prefs, true)).toEqual({ send: true });
  });
  it("never sends marketing without recorded opt-in", () => {
    expect(decideDelivery("marketing", "email", prefs, true)).toEqual({ send: false, reason: "no_marketing_consent" });
    expect(decideDelivery("marketing", "email", null, true)).toEqual({ send: false, reason: "no_consent_record" });
  });
  it("respects channel-specific opt-in and unsubscribe", () => {
    const opted = { ...prefs, marketing_email: true, marketing_consent_at: "2026-01-01" };
    expect(decideDelivery("marketing", "email", opted, true)).toEqual({ send: true });
    expect(decideDelivery("marketing", "sms", opted, true).send).toBe(false);
    expect(decideDelivery("marketing", "email", { ...opted, unsubscribed_at: "2026-02-01" }, true)).toEqual({ send: false, reason: "unsubscribed" });
  });
  it("requires WhatsApp opt-in and an address", () => {
    expect(decideDelivery("transactional", "whatsapp", prefs, true).send).toBe(false);
    expect(decideDelivery("transactional", "email", prefs, false)).toEqual({ send: false, reason: "no_address" });
    expect(decideDelivery("transactional", "sms", { ...prefs, transactional_sms: false }, true).send).toBe(false);
  });
});

describe("message templates", () => {
  it("fills variables and drops unknown ones", () => {
    expect(renderTemplate("Hi {{first_name}}, cleaned at {{time}}{{nope}}.", { first_name: "Sarah", time: "10:42" })).toBe("Hi Sarah, cleaned at 10:42.");
  });
  it("formats dates and money for messages", () => {
    const v = buildVars({ from: "2026-09-09", to: "2026-09-11", price_pence: 2000 }, {});
    expect(v.from_date).toBe("Wed 9 Sep");
    expect(v.to_date).toBe("Fri 11 Sep");
    expect(v.price).toBe("£20");
    expect(renderTemplate("moves from {{from_date}} to {{to_date}}", v)).toBe("moves from Wed 9 Sep to Fri 11 Sep");
  });
  it("uses a friendly first name", () => {
    expect(firstName("Sarah Mitchell")).toBe("Sarah");
    expect(firstName("")).toBe("there");
  });
});

describe("postcodes", () => {
  it("normalises UK postcodes", () => {
    expect(normalisePostcode("dh14el")).toBe("DH1 4EL");
    expect(normalisePostcode(" SW1A 1AA ")).toBe("SW1A 1AA");
    expect(normalisePostcode("NE3 5QT")).toBe("NE3 5QT");
    expect(normalisePostcode("12345")).toBeNull();
    expect(normalisePostcode("DH1")).toBeNull();
  });
  it("derives sector and district", () => {
    expect(postcodeSector("dh1 4el")).toBe("DH1 4");
    expect(postcodeDistrict("SW1A 1AA")).toBe("SW1A");
  });
});

import { lookupPostcode } from "@/lib/postcode/postcodes-io";
describe("Postcodes.io lookup", () => {
  const respond = (status: number, body?: unknown) => (async () => new Response(body ? JSON.stringify(body) : null, { status })) as unknown as typeof fetch;
  it("returns the centroid for a real postcode", async () => {
    const r = await lookupPostcode("dh14el", respond(200, { result: { postcode: "DH1 4EL", latitude: 54.78, longitude: -1.57, admin_district: "County Durham" } }));
    expect(r).toEqual({ ok: true, info: { postcode: "DH1 4EL", lat: 54.78, lng: -1.57, adminDistrict: "County Durham" } });
  });
  it("distinguishes unknown postcodes from an unavailable service", async () => {
    expect(await lookupPostcode("DH1 9ZZ", respond(404))).toEqual({ ok: false, reason: "not_found" });
    expect(await lookupPostcode("DH1 4EL", respond(503))).toEqual({ ok: false, reason: "unavailable" });
    expect(await lookupPostcode("DH1 4EL", (async () => { throw new Error("offline"); }) as unknown as typeof fetch)).toEqual({ ok: false, reason: "unavailable" });
    expect(await lookupPostcode("not a postcode", respond(200))).toEqual({ ok: false, reason: "invalid" });
  });
});
