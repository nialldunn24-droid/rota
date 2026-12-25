export type Channel = "sms" | "whatsapp" | "email";
export type Category = "transactional" | "marketing";

export interface Preferences {
  transactional_sms: boolean;
  transactional_email: boolean;
  whatsapp_opt_in: boolean;
  marketing_email: boolean;
  marketing_sms: boolean;
  marketing_consent_at: string | null;
  unsubscribed_at: string | null;
}

export type Decision = { send: true } | { send: false; reason: string };

/**
 * PECR/UK GDPR: marketing needs a recorded, unwithdrawn opt-in for that channel.
 * Transactional (service) messages respect channel opt-outs. WhatsApp needs an explicit opt-in.
 */
export function decideDelivery(category: Category, channel: Channel, prefs: Preferences | null, hasAddress: boolean): Decision {
  if (!hasAddress) return { send: false, reason: "no_address" };
  if (!prefs) return category === "transactional" ? { send: true } : { send: false, reason: "no_consent_record" };
  if (channel === "whatsapp" && !prefs.whatsapp_opt_in) return { send: false, reason: "whatsapp_not_opted_in" };
  if (category === "marketing") {
    if (prefs.unsubscribed_at) return { send: false, reason: "unsubscribed" };
    if (!prefs.marketing_consent_at) return { send: false, reason: "no_marketing_consent" };
    if (channel === "email" && !prefs.marketing_email) return { send: false, reason: "no_marketing_consent" };
    if ((channel === "sms" || channel === "whatsapp") && !prefs.marketing_sms) return { send: false, reason: "no_marketing_consent" };
    return { send: true };
  }
  if (channel === "sms" && !prefs.transactional_sms) return { send: false, reason: "sms_opted_out" };
  if (channel === "email" && !prefs.transactional_email) return { send: false, reason: "email_opted_out" };
  return { send: true };
}

/** The exact opt-in wording shown at checkout and in settings; stored as consent evidence. */
export const MARKETING_CONSENT_WORDING =
  "Send me occasional offers for seasonal services by email and text. You can unsubscribe at any time.";
