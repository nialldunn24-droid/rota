import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth/session";
import { isSameOrigin } from "@/lib/http/same-origin";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Operator job actions used by the PWA's offline queue. Each call runs as the
 * operator (their session), so start_job / complete_job / fail_job enforce
 * assignment with auth.uid(). Responses say whether a failure is worth retrying.
 */
const uuid = z.string().uuid();
const completeBody = z.object({
  method: z.enum(["photo", "qr", "partner_confirmed"]),
  submissionId: uuid,
  photoPath: z.string().max(300).optional(),
  qrTokens: z.array(z.string().regex(/^[0-9a-f]{32}$/)).max(20).optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  capturedAt: z.string().datetime({ offset: true }).optional(),
});
const failBody = z.object({ reason: z.string().trim().min(3).max(300), submissionId: uuid });
const proofBody = z.object({ contentType: z.enum(["image/jpeg", "image/webp", "image/png"]), submissionId: uuid });

function fail(status: number, code: string, message: string, retry = false) {
  return NextResponse.json({ ok: false, code, message, retry }, { status });
}

function fromDb(message: string) {
  if (/job not found/.test(message)) return fail(404, "not_found", "This job isn't assigned to you any more.");
  if (/qr_mismatch/.test(message)) return fail(422, "qr_mismatch", "Those stickers don't match this address. Scan again or take a photo.");
  if (/already_completed/.test(message)) return fail(409, "already_completed", "This job was already completed.");
  if (/not due yet/.test(message)) return fail(422, "not_due", "This job isn't due yet.");
  if (/proof photo not uploaded/.test(message)) return fail(409, "photo_missing", "The photo didn't arrive. It will be uploaded again.", true);
  if (/photo_required/.test(message)) return fail(422, "photo_required", "This job needs a photo of the finished work.");
  if (/operator not approved/.test(message)) return fail(403, "not_approved", "Your account isn't approved for jobs yet.");
  if (/cannot be (completed|started) from|cannot fail from/.test(message)) return fail(409, "wrong_state", "This job has been changed by the office. Pull down to refresh.");
  return fail(500, "server_error", "Something went wrong. We'll keep trying.", true);
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string; action: string }> }) {
  if (!isSameOrigin(req)) return fail(403, "bad_origin", "Forbidden");
  const { id, action } = await params;
  if (!uuid.safeParse(id).success) return fail(404, "not_found", "Not found");
  const user = await getSessionUser();
  if (!user) return fail(401, "signed_out", "Please sign in again. Your work is saved on this phone.", true);
  if (!user.roles.includes("operator")) return fail(403, "forbidden", "Forbidden");
  const db = await createClient();
  const json = await req.json().catch(() => ({}));

  switch (action) {
    case "start": {
      const { error } = await db.rpc("start_job", { p_job: id });
      return error ? fromDb(error.message) : NextResponse.json({ ok: true });
    }
    case "proof-url": {
      const body = proofBody.safeParse(json);
      if (!body.success) return fail(400, "invalid", "Invalid request");
      // Assignment is checked here through RLS before the service role signs an upload URL.
      const { data: job } = await db.from("jobs").select("id,operator_id,status").eq("id", id).maybeSingle();
      if (!job || job.operator_id !== user.id) return fail(404, "not_found", "This job isn't assigned to you any more.");
      if (!["scheduled", "in_progress"].includes(job.status)) return fail(409, "wrong_state", "This job is already closed.");
      const ext = body.data.contentType.split("/")[1]!.replace("jpeg", "jpg");
      const path = `${id}/${body.data.submissionId}.${ext}`;
      const { data, error } = await createAdminClient().storage.from("job-proofs").createSignedUploadUrl(path, { upsert: true });
      if (error || !data) return fail(503, "storage_unavailable", "Photo storage isn't reachable. We'll keep trying.", true);
      return NextResponse.json({ ok: true, path, uploadUrl: data.signedUrl });
    }
    case "complete": {
      const body = completeBody.safeParse(json);
      if (!body.success) return fail(400, "invalid", "Invalid request");
      const b = body.data;
      if (b.method === "photo" && !b.photoPath?.startsWith(`${id}/`)) return fail(400, "invalid", "Invalid photo");
      const { data, error } = await db.rpc("complete_job", {
        p_job: id, p_method: b.method, p_submission_id: b.submissionId, p_photo_path: b.photoPath ?? undefined,
        p_qr_tokens: b.qrTokens ?? undefined, p_lat: b.lat ?? undefined, p_lng: b.lng ?? undefined, p_captured_at: b.capturedAt ?? undefined,
      });
      return error ? fromDb(error.message) : NextResponse.json({ ok: true, result: data });
    }
    case "fail": {
      const body = failBody.safeParse(json);
      if (!body.success) return fail(400, "invalid", "Tell us what stopped you (at least a few words).");
      const { error } = await db.rpc("fail_job", { p_job: id, p_reason: body.data.reason, p_submission_id: body.data.submissionId });
      return error ? fromDb(error.message) : NextResponse.json({ ok: true });
    }
    default:
      return fail(404, "not_found", "Not found");
  }
}
