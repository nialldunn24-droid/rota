"use client";
import Link from "next/link";
import { useEffect } from "react";
import { Check, Clock } from "lucide-react";
import type { Stop } from "@/lib/services/operator";
import { useQueue } from "./shell";
import { cn } from "@/lib/utils";
import { directionsUrl } from "@/lib/operator/directions";

/** Applies queued (not yet uploaded) work on top of what the server last said. */
export function useLocalStatus(stops: Stop[]) {
  const { items } = useQueue();
  const queued = new Map(items.filter((i) => i.kind !== "start").map((i) => [i.jobId, i.kind]));
  return stops.map((s) => {
    const q = queued.get(s.jobId);
    return { ...s, localStatus: q === "complete" ? "queued_done" : q === "fail" ? "queued_failed" : s.status };
  });
}

export function usePrecache(urls: string[]) {
  const key = urls.join(",");
  useEffect(() => {
    if (!key || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: "precache", urls: key.split(",") })).catch(() => undefined);
  }, [key]);
}

const OPEN = new Set(["scheduled", "in_progress"]);

export function StopList({ stops, canWork }: { stops: Stop[]; canWork: boolean }) {
  const rows = useLocalStatus(stops);
  const current = rows.find((r) => OPEN.has(r.localStatus));
  usePrecache(rows.filter((r) => OPEN.has(r.localStatus)).slice(0, 8).map((r) => `/operator/jobs/${r.jobId}`));
  return (
    <ol className="flex flex-col gap-2.5">
      {rows.map((s) => {
        const done = s.localStatus === "completed" || s.localStatus === "queued_done";
        const closed = !OPEN.has(s.localStatus) && !done;
        const isCurrent = current?.jobId === s.jobId;
        return (
          <li key={s.jobId}>
            <div className={cn("flex items-center gap-3 rounded-[20px] bg-white p-4 text-racing-dark", (done || closed) && "opacity-60", isCurrent && "border-4 border-zest")}>
              <span className={cn("flex size-11 flex-none items-center justify-center rounded-full font-display text-xl font-extrabold",
                done ? "bg-success text-white" : closed ? "bg-sand text-racing-dark" : "bg-racing-dark text-zest")} aria-hidden>
                {done ? <Check className="size-6" /> : s.position}
              </span>
              <Link href={`/operator/jobs/${s.jobId}`} className="min-w-0 flex-1">
                <span className="block truncate font-display text-[21px] font-extrabold leading-tight">{s.productName ? `${s.productName} · ` : ""}{s.address}</span>
                <span className="block text-[15px]">
                  {s.postcode} · {s.binCount ? `${s.binCount} ${s.binCount === 1 ? "bin" : "bins"}` : "one-off"}
                  {s.hazards ? ` · ${s.hazards}` : ""}
                  {s.localStatus === "queued_done" ? <> · <Clock className="inline size-4" aria-hidden /> Saved, uploading</> : null}
                  {s.localStatus === "completed" && s.completedAt ? ` · Done ${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(new Date(s.completedAt))}` : null}
                  {s.localStatus === "failed" || s.localStatus === "queued_failed" ? " · Couldn't access" : null}
                  {s.localStatus === "skipped" ? " · Skipped by customer" : null}
                </span>
                {isCurrent && s.instructions ? <span className="mt-1 inline-block rounded-lg bg-zest px-2 py-1 text-sm font-bold">{s.instructions.length > 40 ? s.instructions.slice(0, 38) + "…" : s.instructions}</span> : null}
              </Link>
              {OPEN.has(s.localStatus) && canWork ? (
                <a href={directionsUrl(s)} target="_blank" rel="noopener" aria-label={`Directions to ${s.address}`}
                  className="flex min-h-[72px] min-w-[72px] flex-none items-center justify-center rounded-[16px] bg-zest text-[15px] font-bold text-racing-dark">Go</a>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function TodaySummary({ stops, expectedPence, earnedPence, finish }: { stops: Stop[]; expectedPence: number; earnedPence: number; finish: string | null }) {
  const rows = useLocalStatus(stops);
  const doneRows = rows.filter((r) => r.localStatus === "completed" || r.localStatus === "queued_done");
  const queuedPence = rows.filter((r) => r.localStatus === "queued_done").reduce((s, r) => s + r.earnPence, 0);
  const todo = rows.filter((r) => OPEN.has(r.localStatus)).length;
  const next = rows.find((r) => OPEN.has(r.localStatus));
  const pct = rows.length ? Math.round((doneRows.length / rows.length) * 100) : 0;
  const fmt = (p: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(p / 100);
  usePrecache(next ? [`/operator/jobs/${next.jobId}`, "/operator/routes"] : []);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end justify-between rounded-[20px] bg-racing p-4">
        <div><p className="text-[15px] text-[#C9D8CF]">Earnings today</p><p className="font-display text-[52px] font-extrabold leading-none text-zest">{fmt(earnedPence + queuedPence)}</p></div>
        <p className="text-right text-[15px] text-[#C9D8CF]">of {fmt(expectedPence)}<br />expected</p>
      </div>
      <div className="grid grid-cols-3 gap-2.5 text-center">
        {[[String(doneRows.length), "Done"], [String(todo), "To do"], [finish ?? "–", "Finish"]].map(([v, l]) => (
          <div key={l} className="rounded-[20px] bg-racing px-1 py-3"><p className="font-display text-[34px] font-extrabold leading-tight">{v}</p><p className="text-sm text-[#C9D8CF]">{l}</p></div>
        ))}
      </div>
      <div className="rounded-[20px] bg-racing p-4">
        <p className="mb-2.5 flex justify-between font-semibold"><span>Route progress</span><span>{doneRows.length} of {rows.length}</span></p>
        <div className="h-4 rounded-lg bg-moss" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Route progress"><div className="h-4 rounded-lg bg-zest" style={{ width: `${pct}%` }} /></div>
      </div>
      {next ? (
        <>
          <Link href={`/operator/jobs/${next.jobId}`} className="flex items-center gap-3 rounded-[20px] bg-white p-4 text-racing-dark">
            <span className="flex size-11 flex-none items-center justify-center rounded-full bg-racing-dark font-display text-xl font-extrabold text-zest">{next.position}</span>
            <span><span className="block font-display text-[22px] font-extrabold leading-tight">{next.address}</span><span className="block">{next.postcode} · {next.binCount ? `${next.binCount} ${next.binCount === 1 ? "bin" : "bins"}` : next.productName}</span></span>
          </Link>
          <Link href={`/operator/jobs/${next.jobId}`} className="flex min-h-[72px] items-center justify-center rounded-[20px] bg-zest text-[22px] font-bold text-racing-dark">{doneRows.length ? "Continue route" : "Start route"}</Link>
        </>
      ) : rows.length ? (
        <p className="rounded-[20px] bg-success p-4 text-lg font-bold text-white">Route finished. Nice work.</p>
      ) : null}
    </div>
  );
}
