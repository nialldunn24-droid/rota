import { cn } from "@/lib/utils";

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-[16px] border border-line bg-white p-5 md:p-6", className)} {...props} />;
}

export function Notice({ tone = "info", title, children, className }: { tone?: "info" | "success" | "warning" | "error"; title?: string; children?: React.ReactNode; className?: string }) {
  const styles = {
    info: "bg-mist border-moss/30 text-ink",
    success: "bg-[#D8EFE0] border-success/40 text-[#14532D]",
    warning: "bg-[#FBE8C8] border-warning/40 text-[#7A4A00]",
    error: "bg-[#F9DEDC] border-error/40 text-[#8C1D18]",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={cn("rounded-[12px] border px-4 py-3 text-[15px] leading-snug", styles, className)}>
      {title ? <p className="font-semibold">{title}</p> : null}
      {children ? <div className={title ? "mt-0.5" : undefined}>{children}</div> : null}
    </div>
  );
}

export function Progress({ value, max, label, className, dark }: { value: number; max: number; label: string; className?: string; dark?: boolean }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}
      className={cn("h-2 w-full overflow-hidden rounded-full", dark ? "bg-op-line" : "bg-sand", className)}>
      <div className={cn("h-full rounded-full", dark ? "bg-zest" : "bg-racing")} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("skeleton h-4", className)} />;
}

export function EmptyState({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="rounded-[16px] border border-dashed border-line-strong bg-chalk px-6 py-10 text-center">
      <p className="font-display text-xl font-bold text-racing">{title}</p>
      {children ? <div className="mx-auto mt-2 max-w-md text-[15px] text-muted">{children}</div> : null}
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}
