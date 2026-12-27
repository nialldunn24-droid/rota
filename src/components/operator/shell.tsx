"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Briefcase, CalendarCheck, Inbox, PoundSterling, User, WifiOff, Check, AlertTriangle, RefreshCw } from "lucide-react";
import { formatPence } from "@/lib/domain/money";
import { listQueue, onQueueChange, syncQueue, type QueueItem } from "@/lib/operator/queue";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/operator", label: "Today", icon: CalendarCheck },
  { href: "/operator/requests", label: "Requests", icon: Inbox },
  { href: "/operator/jobs", label: "Jobs", icon: Briefcase },
  { href: "/operator/earnings", label: "Earnings", icon: PoundSterling },
  { href: "/operator/profile", label: "Me", icon: User },
];

export function OpTabs({ requests = 0 }: { requests?: number }) {
  const path = usePathname();
  const active = (href: string) => (href === "/operator" ? path === href : path.startsWith(href) || (href === "/operator/jobs" && path.startsWith("/operator/routes")) || (href === "/operator/profile" && /^\/operator\/(services|coverage|documents|help|business)/.test(path)));
  return (
    <nav aria-label="Partner" className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-moss bg-op-bg pb-[env(safe-area-inset-bottom)]">
      <ul className="mx-auto flex max-w-xl">
        {TABS.map(({ href, label, icon: Icon }) => (
          <li key={href} className="flex-1">
            <Link href={href} aria-current={active(href) ? "page" : undefined}
              className={cn("flex min-h-[72px] flex-col items-center justify-center gap-1 text-sm font-bold", active(href) ? "bg-zest text-racing-dark" : "text-[#C9D8CF]")}>
              <span className="relative"><Icon className="size-6" aria-hidden />{href === "/operator/requests" && requests ? <span className="absolute -right-3.5 -top-1.5 grid min-w-5 place-items-center rounded-full bg-white px-1 text-xs font-bold text-racing-dark"><span className="sr-only">New: </span>{requests}</span> : null}</span>{label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => { window.removeEventListener("online", cb); window.removeEventListener("offline", cb); };
}

/** Registers the service worker and keeps the offline queue syncing. */
export function useQueue() {
  const [items, setItems] = useState<QueueItem[]>([]);
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  useEffect(() => {
    const refresh = () => listQueue().then(setItems).catch(() => setItems([]));
    const up = () => void syncQueue({ force: true });
    void refresh();
    const off = onQueueChange(refresh);
    window.addEventListener("online", up);
    return () => { off(); window.removeEventListener("online", up); };
  }, []);
  return { items, online };
}

export function OpRuntime() {
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/operator" }).catch(() => undefined);
    void syncQueue();
    const t = setInterval(() => void syncQueue(), 20_000);
    const vis = () => document.visibilityState === "visible" && void syncQueue();
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, []);
  return null;
}

/** Offline, pending, synced and failed states (OpStates design). */
export function SyncBar() {
  const { items, online } = useQueue();
  const [synced, setSynced] = useState<{ n: number; pence: number; at: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let n = 0, pence = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ earnPence: number }>).detail;
      n += 1; pence += d.earnPence;
      setSynced({ n, pence, at: new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(new Date()) });
      clearTimeout(timer);
      timer = setTimeout(() => { setSynced(null); n = 0; pence = 0; }, 8000);
    };
    window.addEventListener("rota-synced", on);
    return () => { window.removeEventListener("rota-synced", on); clearTimeout(timer); };
  }, []);
  const failed = items.filter((i) => i.error?.permanent || (i.attempts >= 3 && i.error?.code !== "offline"));
  const waiting = items.filter((i) => !failed.includes(i) && i.kind !== "start");
  const retry = async () => { setBusy(true); try { await syncQueue({ force: true }); } finally { setBusy(false); } };

  if (failed.length) {
    const f = failed[0]!;
    return (
      <div role="alert" className="mx-4 mt-3 rounded-[20px] border-[3px] border-[#F2B8B5] bg-[#3a1512] p-4 text-chalk">
        <p className="flex items-center gap-2 text-lg font-bold"><AlertTriangle className="size-6 text-[#F2B8B5]" aria-hidden />{failed.length} {failed.length === 1 ? "job didn't" : "jobs didn't"} upload.{f.error?.permanent ? "" : " We'll keep trying."}</p>
        <p className="mt-1">{f.address} · {f.error?.message}</p>
        <p className="mt-1 text-sm text-[#C9D8CF]">{f.error?.permanent ? "Open the job to redo the proof." : "Your clean is safe on this phone."}</p>
        <div className="mt-3 flex gap-3">
          <button onClick={retry} disabled={busy} className="flex min-h-16 flex-1 items-center justify-center gap-2 rounded-[16px] bg-zest text-lg font-bold text-racing-dark"><RefreshCw className={cn("size-5", busy && "animate-spin")} aria-hidden />Retry now</button>
          {f.error?.permanent ? <Link href={`/operator/jobs/${f.jobId}`} className="flex min-h-16 flex-1 items-center justify-center rounded-[16px] border-[3px] border-zest text-lg font-bold text-zest">Open job</Link> : null}
        </div>
      </div>
    );
  }
  if (!online || waiting.length) {
    return (
      <div role="status" className="mx-4 mt-3 rounded-[20px] bg-[#3d3a12] p-4 text-chalk">
        <p className="flex items-center gap-2 text-lg font-bold">{online ? <RefreshCw className="size-5 animate-spin" aria-hidden /> : <WifiOff className="size-6 text-zest" aria-hidden />}
          {online ? `Uploading ${waiting.length} ${waiting.length === 1 ? "job" : "jobs"}…` : "Offline. Your work is saved on this phone."}</p>
        {waiting.length ? <ul className="mt-2 space-y-1">{waiting.map((w) => <li key={w.id} className="flex justify-between"><span>{w.address}</span><span className="text-sm text-[#C9D8CF]">Saved · waiting for signal</span></li>)}</ul> : null}
        {!online ? <p className="mt-2 text-sm text-[#C9D8CF]">Keep going. Everything uploads when you&apos;re back online.</p> : null}
      </div>
    );
  }
  if (synced) {
    return (
      <div role="status" className="mx-4 mt-3 rounded-[20px] bg-success p-4 text-white">
        <p className="flex items-center gap-2 text-lg font-bold"><Check className="size-6" aria-hidden />All synced. {synced.n} {synced.n === 1 ? "job" : "jobs"} uploaded at {synced.at}.</p>
        <p className="mt-1">{formatPence(synced.pence)} added to today&apos;s earnings</p>
      </div>
    );
  }
  return null;
}

export function OnlinePill() {
  const { online } = useQueue();
  return online
    ? <span className="rounded-full bg-zest px-3.5 py-2 text-sm font-bold text-racing-dark">● Online</span>
    : <span className="rounded-full bg-[#3d3a12] px-3.5 py-2 text-sm font-bold text-zest">● Offline</span>;
}
