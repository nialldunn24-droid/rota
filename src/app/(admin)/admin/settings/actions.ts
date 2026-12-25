"use server";
import { adminAct, str } from "@/lib/admin/act";
import { assertRole } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { must } from "@/lib/supabase/must";

/**
 * Puts a permanently failed background task back in the queue. Tasks are
 * idempotent by design (dedupe keys, provider idempotency keys), so a retry
 * cannot double-send or double-charge. background_tasks has no client grants,
 * hence the service client after the admin check.
 */
export async function retryTask(f: FormData) {
  await adminAct({ back: "/admin/settings#tasks", ok: "Task queued to run again." }, async () => {
    const actor = await assertRole("admin");
    const id = str(f, "task");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return "Task not found.";
    const db = createAdminClient();
    const rows = await must(db.from("background_tasks").update({ status: "pending", attempts: 0, run_at: new Date().toISOString(), locked_at: null })
      .eq("id", id).eq("status", "failed").select("id,task_type"));
    if (!rows.length) return "That task is not in a failed state.";
    await must(db.from("audit_logs").insert({ actor_id: actor.id, action: "task.retry", entity_type: "background_task", entity_id: id, after: { task_type: rows[0]!.task_type } }));
    return null;
  });
}
