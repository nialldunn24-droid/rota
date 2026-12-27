"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Camera, Check, QrCode, X } from "lucide-react";
import { formatPence } from "@/lib/domain/money";
import { compressPhoto, currentPosition, distanceM, qrDetector, tokenFromQr, type Fix } from "@/lib/operator/capture";
import { enqueue, newSubmissionId, removeItem } from "@/lib/operator/queue";
import { useQueue } from "./shell";

type Props = {
  jobId: string; address: string; earnPence: number; binCount: number; isBinClean: boolean; photoOptional?: boolean;
  lat: number | null; lng: number | null; status: string; due: boolean; dueLabel: string; nextJobId: string | null;
};
type Step = "ready" | "started" | "scan" | "photo" | "saved" | "fail";

const big = "flex min-h-[72px] w-full items-center justify-center gap-2 rounded-[20px] text-[22px] font-bold";
const ghost = "flex min-h-[60px] w-full items-center justify-center gap-2 rounded-[20px] border-[3px] border-zest text-lg font-bold text-zest";

export function JobFlow(p: Props) {
  const { items } = useQueue();
  const queued = items.find((i) => i.jobId === p.jobId && i.kind !== "start");
  const [step, setStep] = useState<Step>(p.status === "in_progress" ? "started" : "ready");
  const [tokens, setTokens] = useState<string[]>([]);

  if (p.status === "completed" || (queued?.kind === "complete" && !queued.error?.permanent) || step === "saved") {
    return (
      <div className="flex flex-col gap-3 px-4 pb-4">
        <p className="flex items-center gap-2 rounded-[20px] bg-success p-4 text-lg font-bold text-white"><Check className="size-6" aria-hidden />
          {p.status === "completed" ? "Job complete." : "Saved on this phone. It uploads automatically."}</p>
        {p.nextJobId ? <Link href={`/operator/jobs/${p.nextJobId}`} className={`${big} bg-zest text-racing-dark`}>Next job</Link>
          : <Link href="/operator" className={`${big} bg-zest text-racing-dark`}>Back to today</Link>}
      </div>
    );
  }
  if (p.status === "failed" || queued?.kind === "fail") {
    return <div className="px-4 pb-4"><p className="rounded-[20px] bg-racing p-4 text-lg">Marked as not done. The customer has been told.</p></div>;
  }
  if (!["scheduled", "in_progress"].includes(p.status)) {
    return <div className="px-4 pb-4"><p className="rounded-[20px] bg-racing p-4 text-lg">This job is {p.status.replace("_", " ")}. Nothing to do.</p></div>;
  }
  if (!p.due) {
    return <div className="px-4 pb-4"><p className="rounded-[20px] bg-racing p-4 text-lg">Due {p.dueLabel}. You can start it on the day.</p></div>;
  }

  const permanentError = queued?.error?.permanent ? <p role="alert" className="rounded-[16px] bg-[#3a1512] p-4 text-lg">{queued.error.message}</p> : null;
  const redo = async () => { if (queued) await removeItem(queued.id); };

  if (step === "scan") return <QrStep {...p} tokens={tokens} setTokens={setTokens} onPhoto={() => setStep("photo")} onDone={async () => {
    await redo();
    const fix = await currentPosition(4000);
    await enqueue({ id: newSubmissionId(), jobId: p.jobId, kind: "complete", address: p.address, earnPence: p.earnPence, method: "qr", qrTokens: tokens,
      lat: fix?.lat ?? null, lng: fix?.lng ?? null, capturedAt: new Date().toISOString() });
    setStep("saved");
  }} />;
  if (step === "photo") return <PhotoStep {...p} onBack={() => setStep("started")} onDone={async (blob, fix, at) => {
    await redo();
    await enqueue({ id: newSubmissionId(), jobId: p.jobId, kind: "complete", address: p.address, earnPence: p.earnPence, method: "photo",
      photo: blob, contentType: "image/jpeg", lat: fix?.lat ?? null, lng: fix?.lng ?? null, capturedAt: at });
    setStep("saved");
  }} />;
  if (step === "fail") return <FailStep bins={p.isBinClean} onBack={() => setStep(p.status === "in_progress" ? "started" : "ready")} onDone={async (reason) => {
    await enqueue({ id: newSubmissionId(), jobId: p.jobId, kind: "fail", address: p.address, earnPence: 0, reason });
  }} />;

  if (step === "ready") {
    return (
      <div className="flex flex-col gap-2.5 px-4 pb-4">
        {permanentError}
        <button className={`${big} bg-zest text-racing-dark`} onClick={async () => {
          await enqueue({ id: newSubmissionId(), jobId: p.jobId, kind: "start", address: p.address, earnPence: 0 });
          setStep("started");
        }}>Start job</button>
        <button className={ghost} onClick={() => setStep("fail")}>{p.isBinClean ? "Can't access" : "Can't do the job"}</button>
      </div>
    );
  }
  const canScan = p.isBinClean && qrDetector() !== null;
  return (
    <div className="flex flex-col gap-2.5 px-4 pb-4">
      {permanentError}
      <p className="text-lg font-semibold">{p.isBinClean ? "Clean done? Add proof to complete the job." : p.photoOptional ? "All done? Add a photo if you can. It helps if there's a question later." : "All done? Take a photo of the finished work."}</p>
      {canScan ? <button className={`${big} bg-zest text-racing-dark`} onClick={() => { setTokens([]); setStep("scan"); }}><QrCode className="size-7" aria-hidden />Scan bin stickers</button> : null}
      <button className={canScan ? ghost : `${big} bg-zest text-racing-dark`} onClick={() => setStep("photo")}><Camera className="size-7" aria-hidden />Take a photo</button>
      {p.photoOptional ? <button className={ghost} onClick={async () => {
        await redo();
        const fix = await currentPosition(4000);
        await enqueue({ id: newSubmissionId(), jobId: p.jobId, kind: "complete", address: p.address, earnPence: p.earnPence, method: "partner_confirmed", lat: fix?.lat ?? null, lng: fix?.lng ?? null, capturedAt: new Date().toISOString() });
        setStep("saved");
      }}>Complete without a photo</button> : null}
      <button className="min-h-14 text-lg font-semibold text-[#C9D8CF] underline" onClick={() => setStep("fail")}>{p.isBinClean ? "Can't access" : "Can't do the job"}</button>
    </div>
  );
}

function QrStep(p: Props & { tokens: string[]; setTokens: (t: string[]) => void; onPhoto: () => void; onDone: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [supported] = useState(() => Boolean(qrDetector()));
  const [cameraError, setError] = useState<string | null>(null);
  const error = supported ? cameraError : "This phone can't scan codes here.";
  const { tokens, setTokens } = p;
  const seen = useRef(new Set<string>(tokens));
  useEffect(() => {
    const detector = qrDetector();
    if (!detector) return;
    let stream: MediaStream | null = null, stop = false, timer: ReturnType<typeof setTimeout>;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stop) return stream.getTracks().forEach((t) => t.stop());
        video.current!.srcObject = stream;
        await video.current!.play();
        const tick = async () => {
          if (stop) return;
          try {
            for (const code of await detector.detect(video.current!)) {
              const t = tokenFromQr(code.rawValue);
              if (t && !seen.current.has(t)) { seen.current.add(t); setTokens([...seen.current]); navigator.vibrate?.(80); }
            }
          } catch { /* frame not ready */ }
          timer = setTimeout(tick, 250);
        };
        void tick();
      } catch {
        setError("Camera blocked. Allow camera access, or take a photo instead.");
      }
    })();
    return () => { stop = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [setTokens]);
  const need = Math.max(1, p.binCount);
  const done = tokens.length >= need;
  return (
    <div className="flex flex-col gap-3 px-4 pb-4">
      <h2 className="font-display text-[28px] font-extrabold">Scan the bin sticker</h2>
      <div className="relative aspect-[3/4] overflow-hidden rounded-[20px] bg-black">
        <video ref={video} className="size-full object-cover" muted playsInline aria-label="Camera view" />
        <div className="pointer-events-none absolute inset-[18%] rounded-[24px] border-4 border-zest" aria-hidden />
      </div>
      {error ? <p role="alert" className="rounded-[16px] bg-[#3a1512] p-3 text-lg">{error}</p> : null}
      <p className="rounded-[16px] bg-racing p-4 text-xl font-bold" aria-live="polite">
        {done ? <span className="flex items-center gap-2"><Check className="size-6 text-zest" aria-hidden />All {need} {need === 1 ? "bin" : "bins"} scanned</span>
          : `Bin ${tokens.length} of ${need} scanned${tokens.length ? ` · point at bin ${tokens.length + 1}` : ""}`}
      </p>
      {done ? <button className={`${big} bg-zest text-racing-dark`} onClick={p.onDone}>Complete job · {formatPence(p.earnPence)}</button> : null}
      <button className={ghost} onClick={p.onPhoto}><Camera className="size-6" aria-hidden />Take a photo instead</button>
    </div>
  );
}

function PhotoStep(p: Props & { onBack: () => void; onDone: (b: Blob, fix: Fix, at: string) => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string; at: string } | null>(null);
  const [fix, setFix] = useState<Fix | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { input.current?.click(); }, []);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      const blob = await compressPhoto(f);
      setPhoto({ blob, url: URL.createObjectURL(blob), at: new Date().toISOString() });
      setFix(undefined);
      setFix(await currentPosition());
    } catch { setError("That photo couldn't be read. Try again."); }
  };
  const near = fix && p.lat != null && p.lng != null ? distanceM(fix, { lat: p.lat, lng: p.lng }) <= Math.max(150, fix.accuracy) : null;
  const time = photo ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(new Date(photo.at)) : "";
  return (
    <div className="flex flex-col gap-3 px-4 pb-4">
      <h2 className="font-display text-[28px] font-extrabold">{p.isBinClean ? "Photo of cleaned bins" : "Photo of the finished work"}</h2>
      <input ref={input} type="file" accept="image/*" capture="environment" className="sr-only" aria-label="Take photo" onChange={(e) => onFile(e.target.files?.[0])} />
      {photo ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
          <img src={photo.url} alt="Your photo of the finished work" className="aspect-[3/4] w-full rounded-[20px] object-cover" />
          <p className="flex items-center justify-between rounded-[16px] bg-racing p-4 text-lg">
            <span>{time} · {fix === undefined ? "Finding location…" : near === true ? "GPS matched" : near === false ? "GPS not at address" : "No GPS"}</span>
            <span className="font-bold text-zest">✓ Ready</span>
          </p>
          {error ? <p role="alert">{error}</p> : null}
          <button disabled={busy} className={`${big} bg-zest text-racing-dark disabled:opacity-60`} onClick={async () => { setBusy(true); try { await p.onDone(photo.blob, fix ?? null, photo.at); } finally { setBusy(false); } }}>
            Complete job · {formatPence(p.earnPence)}
          </button>
          <button className={ghost} onClick={() => input.current?.click()}>Retake photo</button>
        </>
      ) : (
        <>
          {error ? <p role="alert" className="rounded-[16px] bg-[#3a1512] p-3 text-lg">{error}</p> : null}
          <button className={`${big} bg-zest text-racing-dark`} onClick={() => input.current?.click()}><Camera className="size-7" aria-hidden />Open camera</button>
          <button className={ghost} onClick={p.onBack}>Back</button>
        </>
      )}
    </div>
  );
}

const BIN_REASONS = ["Gate locked", "Bins not out", "Dog loose", "Blocked by a vehicle", "Unsafe to access"];
const REASONS = ["Nobody home", "Gate locked", "Dog loose", "Unsafe to work", "Not as described"];

function FailStep({ bins, onBack, onDone }: { bins: boolean; onBack: () => void; onDone: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const full = [reason, note.trim()].filter(Boolean).join(": ");
  return (
    <div className="flex flex-col gap-3 px-4 pb-4">
      <div className="flex items-center justify-between"><h2 className="font-display text-[28px] font-extrabold">What stopped you?</h2>
        <button onClick={onBack} aria-label="Close" className="flex size-14 items-center justify-center"><X className="size-7" /></button></div>
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Reason</legend>
        {(bins ? BIN_REASONS : REASONS).map((r) => (
          <label key={r} className={`flex min-h-16 items-center gap-3 rounded-[16px] border-[3px] px-4 text-lg font-semibold ${reason === r ? "border-zest bg-racing" : "border-op-line"}`}>
            <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="size-6 accent-[#E4F05A]" />{r}
          </label>
        ))}
      </fieldset>
      <label className="text-lg font-semibold" htmlFor="fail-note">Anything to add? (optional)</label>
      <textarea id="fail-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className="min-h-24 rounded-[16px] border-2 border-op-line bg-racing p-3 text-lg text-chalk" />
      <button disabled={!reason} className={`${big} bg-zest text-racing-dark disabled:opacity-50`} onClick={() => onDone(full)}>{bins ? "Mark as couldn't access" : "Mark as not done"}</button>
      <p className="text-[#C9D8CF]">We&apos;ll let the customer know. Visits that don&apos;t happen aren&apos;t paid.</p>
    </div>
  );
}
