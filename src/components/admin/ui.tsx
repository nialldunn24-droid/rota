import Link from "next/link";
import { cn } from "@/lib/utils";

export function PageHead({ kicker, title, actions }: { kicker?: React.ReactNode; title: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>{kicker ? <span className="kicker">{kicker}</span> : null}<h1 className="mt-0.5 text-[30px] font-extrabold leading-tight text-racing lg:text-[36px]">{title}</h1></div>
      {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2.5">{actions}</div> : null}
    </div>
  );
}

export function Panel({ title, actions, children, className }: { title?: string; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-[16px] border border-line bg-white p-5", className)}>
      {title || actions ? <div className="mb-3 flex flex-wrap items-center justify-between gap-3">{title ? <h2 className="text-xl font-extrabold text-racing">{title}</h2> : <span />}{actions}</div> : null}
      {children}
    </section>
  );
}

export function Kpi({ label, value, note, tone = "muted" }: { label: string; value: string; note?: string; tone?: "good" | "warn" | "bad" | "muted" }) {
  const c = { good: "text-success", warn: "text-[#7A4A00]", bad: "text-error", muted: "text-muted" }[tone];
  return (
    <div className="rounded-[16px] border border-line bg-white p-5">
      <span className="kicker">{label}</span>
      <div className={cn("mt-1.5 font-display text-[34px] font-extrabold leading-tight", tone === "bad" ? "text-error" : "text-racing")}>{value}</div>
      {note ? <div className={cn("mt-1 text-[13px] font-semibold", c)}>{note}</div> : null}
    </div>
  );
}

export function Table({ head, children, empty, className }: { head: React.ReactNode[]; children: React.ReactNode; empty?: string; className?: string }) {
  const hasRows = Array.isArray(children) ? children.flat().filter(Boolean).length > 0 : Boolean(children);
  return (
    <div className={cn("relative overflow-x-auto", className)} tabIndex={0} role="region" aria-label={`Table: ${head[0]}`}>
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead><tr className="border-b border-line">{head.map((h, i) => <th key={i} scope="col" className="py-2.5 pr-3 text-xs font-semibold uppercase tracking-[.06em] text-muted">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-line">{hasRows ? children : <tr><td colSpan={head.length} className="py-8 text-center text-muted">{empty ?? "Nothing here yet."}</td></tr>}</tbody>
      </table>
    </div>
  );
}
export const td = "py-3 pr-3 align-middle";

export function Flash({ ok, error }: { ok?: string; error?: string }) {
  if (!ok && !error) return null;
  return <p role={error ? "alert" : "status"} className={cn("rounded-[12px] border px-4 py-3 font-medium", error ? "border-error/40 bg-[#FBEAE9] text-error" : "border-success/40 bg-mist text-success")}>{error ?? ok}</p>;
}

export function Tabs({ items }: { items: { href: string; label: string; active: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-2" role="navigation" aria-label="Filter">
      {items.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.active ? "page" : undefined}
          className={cn("inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-semibold", t.active ? "border-racing bg-racing text-white" : "border-line bg-white text-ink hover:border-racing")}>{t.label}</Link>
      ))}
    </div>
  );
}

export const inputCls = "min-h-11 rounded-[12px] border border-line-strong bg-white px-3 text-[15px] focus-visible:outline-zest";
export const btnPrimary = "inline-flex min-h-11 items-center justify-center rounded-full bg-racing px-5 text-sm font-semibold text-white hover:bg-racing-dark disabled:opacity-50";
export const btnSecondary = "inline-flex min-h-11 items-center justify-center rounded-full border border-racing bg-white px-5 text-sm font-semibold text-racing hover:bg-mist disabled:opacity-50";
export const btnDanger = "inline-flex min-h-11 items-center justify-center rounded-full border border-error bg-white px-5 text-sm font-semibold text-error hover:bg-[#FBEAE9]";
export const btnLink = "font-semibold text-racing underline-offset-4 hover:underline";

export const lab = "flex flex-col gap-1 text-sm font-semibold";
export const areaCls = `${inputCls} min-h-24 py-2`;
export function Tick({ name, label, checked }: { name: string; label: string; checked?: boolean }) {
  return <label className="flex min-h-11 items-center gap-2.5 text-[15px]"><input type="checkbox" name={name} defaultChecked={checked} className="size-5 accent-[#0E3B2E]" />{label}</label>;
}
