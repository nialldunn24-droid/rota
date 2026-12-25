"use server";
import { adminAct, str } from "@/lib/admin/act";
import { assertRole } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { launchCampaign } from "@/lib/services/campaigns";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Launches a draft: the audience is rebuilt from live data with consent
 * checks at this moment, then each message is queued. Admin only.
 */
export async function launchCampaignAction(f: FormData) {
  const id = str(f, "id");
  await adminAct({ back: `/admin/campaigns/${id}`, ok: "Campaign launched. Messages are queued and sent by the task runner.", revalidate: ["/admin/campaigns", `/admin/campaigns/${id}`] }, async () => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return "Campaign not found.";
    if (str(f, "confirm") !== "yes") return "Tick the box to confirm you want to send this campaign.";
    const actor = await assertRole("admin");
    const r = await launchCampaign(createAdminClient(), id, actor.id, env().NEXT_PUBLIC_APP_URL);
    if (r.queued === 0) return `No one could be messaged: all ${r.excluded} households in the audience are excluded. The campaign has been marked as sending with nothing queued.`;
    return null;
  });
}
