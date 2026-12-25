import "server-only";
import { z } from "zod";

/**
 * Server-side environment. Values are read lazily so a missing optional
 * integration does not stop the rest of the app from working; each integration
 * checks `isConfigured()` and fails loudly at the point of use instead.
 */
const schema = z.object({
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  GOCARDLESS_ACCESS_TOKEN: z.string().optional(),
  GOCARDLESS_WEBHOOK_SECRET: z.string().optional(),
  GOCARDLESS_ENVIRONMENT: z.enum(["sandbox", "live"]).default("sandbox"),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_CONNECT_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_CONNECT_CLIENT_ID: z.string().optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_PHONE_NUMBER: z.string().optional(),
  TWILIO_WHATSAPP_NUMBER: z.string().optional(),
  GOOGLE_MAPS_API_KEY: z.string().optional(),
  GOOGLE_ROUTES_API_KEY: z.string().optional(),
  EMAIL_PROVIDER_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("Rota <hello@rota.co.uk>"),
  ADDRESS_PROVIDER_API_KEY: z.string().optional(),
  CRON_SECRET: z.string().optional(),
});

export type Env = z.infer<typeof schema>;
let cached: Env | null = null;

export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== "")));
    if (!parsed.success) {
      throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
    }
    cached = parsed.data;
  }
  return cached;
}

export type Integration = "gocardless" | "stripe" | "stripeConnect" | "twilio" | "email" | "googleRoutes" | "address";

export function isConfigured(i: Integration): boolean {
  const e = env();
  switch (i) {
    case "gocardless": return Boolean(e.GOCARDLESS_ACCESS_TOKEN && e.GOCARDLESS_WEBHOOK_SECRET);
    case "stripe": return Boolean(e.STRIPE_SECRET_KEY && e.STRIPE_WEBHOOK_SECRET);
    case "stripeConnect": return Boolean(e.STRIPE_SECRET_KEY);
    case "twilio": return Boolean(e.TWILIO_ACCOUNT_SID && e.TWILIO_AUTH_TOKEN && e.TWILIO_PHONE_NUMBER);
    case "email": return Boolean(e.EMAIL_PROVIDER_API_KEY);
    case "googleRoutes": return Boolean(e.GOOGLE_ROUTES_API_KEY || e.GOOGLE_MAPS_API_KEY);
    case "address": return Boolean(e.ADDRESS_PROVIDER_API_KEY);
  }
}

export class IntegrationNotConfiguredError extends Error {
  constructor(public readonly integration: Integration) {
    super(`${integration} is not configured. Add its credentials to the environment (see .env.example).`);
  }
}

export function requireIntegration(i: Integration): void {
  if (!isConfigured(i)) throw new IntegrationNotConfiguredError(i);
}
