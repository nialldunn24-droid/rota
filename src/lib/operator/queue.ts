"use client";
/**
 * Offline work queue for the operator app.
 *
 * Every job action is written to IndexedDB first and then sent to the server
 * by `syncQueue()`. Each item carries a submission id, and complete_job treats
 * a repeated submission id as a replay, so a retry after a lost response can
 * never complete a job twice or create a second earning.
 */
export type QueueKind = "start" | "complete" | "fail";
export type QueueItem = {
  id: string;            // submission id
  jobId: string;
  kind: QueueKind;
  address: string;
  earnPence: number;
  createdAt: number;
  attempts: number;
  lastTriedAt?: number;
  error?: { code: string; message: string; permanent: boolean };
  method?: "photo" | "qr" | "partner_confirmed";
  photo?: Blob;
  contentType?: string;
  photoPath?: string;
  qrTokens?: string[];
  lat?: number | null;
  lng?: number | null;
  capturedAt?: string;
  reason?: string;
};

const DB = "rota-operator";
const STORE = "queue";
const EVENT = "rota-queue-changed";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); resolve(r.result); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
}

function changed() {
  window.dispatchEvent(new Event(EVENT));
  try { new BroadcastChannel(EVENT).postMessage("changed"); } catch { /* older browsers */ }
}

export async function listQueue(): Promise<QueueItem[]> {
  const all = await tx<QueueItem[]>("readonly", (s) => s.getAll() as IDBRequest<QueueItem[]>);
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export async function enqueue(item: Omit<QueueItem, "createdAt" | "attempts">) {
  await tx("readwrite", (s) => s.put({ ...item, createdAt: Date.now(), attempts: 0 }));
  changed();
  void syncQueue();
}

async function save(item: QueueItem) { await tx("readwrite", (s) => s.put(item)); changed(); }
export async function removeItem(id: string) { await tx("readwrite", (s) => s.delete(id)); changed(); }

export function onQueueChange(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  let bc: BroadcastChannel | null = null;
  try { bc = new BroadcastChannel(EVENT); bc.onmessage = cb; } catch { /* ignore */ }
  return () => { window.removeEventListener(EVENT, cb); bc?.close(); };
}

type ApiResult = { ok: true; [k: string]: unknown } | { ok: false; code: string; message: string; retry: boolean };

async function post(path: string, body: unknown): Promise<ApiResult> {
  try {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
    const json = await res.json().catch(() => null);
    if (json && typeof json.ok === "boolean") return json as ApiResult;
    return { ok: false, code: `http_${res.status}`, message: "The server didn't answer properly.", retry: true };
  } catch {
    return { ok: false, code: "offline", message: "No signal.", retry: true };
  }
}

/** Sends one item. Returns true when it has left the queue. */
async function send(item: QueueItem): Promise<boolean> {
  const base = `/api/operator/jobs/${item.jobId}`;
  let r: ApiResult;
  if (item.kind === "start") {
    r = await post(`${base}/start`, {});
    // A start that the server no longer accepts is harmless: completion carries the proof.
    if (!r.ok && !r.retry) { await removeItem(item.id); return true; }
  } else if (item.kind === "fail") {
    r = await post(`${base}/fail`, { reason: item.reason, submissionId: item.id });
  } else {
    if (item.method === "photo" && !item.photoPath) {
      if (!item.photo) { r = { ok: false, code: "photo_lost", message: "The photo is missing on this phone. Take it again.", retry: false }; return fail(item, r); }
      const u = await post(`${base}/proof-url`, { contentType: item.contentType ?? "image/jpeg", submissionId: item.id });
      if (!u.ok) return fail(item, u);
      try {
        const put = await fetch(String(u.uploadUrl), { method: "PUT", headers: { "content-type": item.contentType ?? "image/jpeg", "x-upsert": "true" }, body: item.photo });
        if (!put.ok) return fail(item, { ok: false, code: put.status === 413 ? "photo_too_large" : "upload_failed", message: put.status === 413 ? "Photo too large" : "Upload failed", retry: put.status !== 413 });
      } catch {
        return fail(item, { ok: false, code: "offline", message: "No signal.", retry: true });
      }
      item = { ...item, photoPath: String(u.path) };
      await save(item);
    }
    r = await post(`${base}/complete`, {
      method: item.method, submissionId: item.id, photoPath: item.photoPath, qrTokens: item.qrTokens,
      lat: item.lat ?? null, lng: item.lng ?? null, capturedAt: item.capturedAt,
    });
    if (!r.ok && r.code === "photo_missing") { await save({ ...item, photoPath: undefined }); return fail(item, r); }
  }
  if (r.ok) {
    await removeItem(item.id);
    if (item.kind === "complete") window.dispatchEvent(new CustomEvent("rota-synced", { detail: { address: item.address, earnPence: item.earnPence } }));
    return true;
  }
  return fail(item, r);
}

async function fail(item: QueueItem, r: Extract<ApiResult, { ok: false }>): Promise<false> {
  await save({ ...item, attempts: item.attempts + 1, lastTriedAt: Date.now(), error: { code: r.code, message: r.message, permanent: !r.retry } });
  return false;
}

let running: Promise<void> | null = null;

let runSeq = 0, activeRun = 0;

/** Sends queued items in order. Safe to call often; only one run happens at a time. */
export function syncQueue(opts: { force?: boolean } = {}): Promise<void> {
  if (running) return running;
  const id = ++runSeq;
  const run: Promise<void> = (async () => {
    await Promise.resolve(); // never finish synchronously: `running` must be set before it is cleared
    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      for (const item of await listQueue()) {
        if (item.error?.permanent && !opts.force) continue;
        // Back off between attempts: 0s, 10s, 30s, 1m, then every 2 minutes.
        const wait = [0, 10_000, 30_000, 60_000][item.attempts] ?? 120_000;
        if (!opts.force && item.lastTriedAt && Date.now() - item.lastTriedAt < wait) continue;
        const ok = await send(item);
        if (!ok && (await listQueue()).find((q) => q.id === item.id)?.error?.code === "offline") break;
      }
    } finally {
      if (activeRun === id) running = null;
    }
  })();
  running = run;
  activeRun = id;
  return run;
}

export function newSubmissionId(): string {
  return crypto.randomUUID();
}
