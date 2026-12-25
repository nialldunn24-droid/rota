import "server-only";
import gocardless, { Environments, type GoCardlessClient } from "gocardless-nodejs";
import { env, requireIntegration } from "@/lib/env";

let client: GoCardlessClient | null = null;

export function gc(): GoCardlessClient {
  requireIntegration("gocardless");
  if (!client) {
    const e = env();
    client = gocardless(e.GOCARDLESS_ACCESS_TOKEN!, e.GOCARDLESS_ENVIRONMENT === "live" ? Environments.Live : Environments.Sandbox);
  }
  return client;
}
