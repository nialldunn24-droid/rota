"use server";
import { clearFunnel } from "@/lib/services/funnel-state";

export async function clearFunnelAction() {
  await clearFunnel();
}
