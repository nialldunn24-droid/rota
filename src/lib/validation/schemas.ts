import { z } from "zod";
import { normalisePostcode } from "@/lib/domain/postcode";

export const postcodeSchema = z.string().trim().transform((v, ctx) => {
  const pc = normalisePostcode(v);
  if (!pc) { ctx.addIssue({ code: "custom", message: "Enter a full UK postcode, like DH1 4EL" }); return z.NEVER; }
  return pc;
});

export const ukMobileSchema = z.string().trim().transform((v, ctx) => {
  const s = v.replace(/[\s()-]/g, "");
  if (!/^(\+44|0)7\d{9}$/.test(s)) { ctx.addIssue({ code: "custom", message: "Enter a UK mobile number, like 07700 900123" }); return z.NEVER; }
  return s.startsWith("+44") ? `0${s.slice(3)}` : s;
});

export const emailSchema = z.string().trim().toLowerCase().email("Enter a full email address, like name@example.com").max(200);

export const addressSchema = z.object({
  line1: z.string().trim().min(3, "Enter the first line of your address").max(200),
  line2: z.string().trim().max(200).optional().transform((v) => v || null),
  town: z.string().trim().min(2, "Enter your town").max(100),
  uprn: z.string().trim().max(20).optional().transform((v) => v || null),
  lat: z.coerce.number().min(49).max(61).optional().nullable(),
  lng: z.coerce.number().min(-9).max(2).optional().nullable(),
  source: z.enum(["provider", "manual"]),
});

export const detailsSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your full name").max(120),
  email: emailSchema,
  mobile: ukMobileSchema,
  accessNotes: z.string().trim().max(500).optional().transform((v) => v || null),
  marketingConsent: z.boolean().default(false),
});

export const binsSchema = z.coerce.number().int().min(1).max(10);
export const uuidSchema = z.string().uuid();
