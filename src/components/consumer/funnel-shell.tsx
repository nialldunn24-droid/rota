import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/shared/brand";

export const FUNNEL_STEPS = 7;

/** Mobile-first funnel frame from the approved design: back, logo, 7-step progress. */
export function FunnelShell({ step, back, onBack, total = FUNNEL_STEPS, children }: { step: number; back?: string; onBack?: () => void; total?: number; children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-chalk">
      <header className="mx-auto flex h-16 max-w-[560px] items-center justify-between px-5">
        {onBack ? (
          <button type="button" onClick={onBack} className="-ml-3 grid size-12 place-items-center rounded-full hover:bg-mist" aria-label="Back"><ArrowLeft /></button>
        ) : back ? (
          <Link href={back} className="-ml-3 grid size-12 place-items-center rounded-full hover:bg-mist" aria-label="Back"><ArrowLeft /></Link>
        ) : <span className="size-12" />}
        <Logo size={30} />
        <span className="size-12" />
      </header>
      <div className="mx-auto max-w-[560px] px-5">
        <div className="flex gap-1.5" role="progressbar" aria-label="Booking progress" aria-valuemin={1} aria-valuemax={total} aria-valuenow={step}
          aria-valuetext={`Step ${step} of ${total}`}>
          {Array.from({ length: total }, (_, i) => (
            <span key={i} className={`h-1.5 flex-1 rounded-full ${i < step ? "bg-racing" : "bg-line"}`} />
          ))}
        </div>
      </div>
      <main id="main" className="mx-auto flex max-w-[560px] flex-col gap-6 px-5 pb-16 pt-8">{children}</main>
    </div>
  );
}

export function FunnelTitle({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div>
      <h1 className="text-[34px] font-extrabold leading-[1.05] text-racing">{children}</h1>
      {sub ? <p className="mt-2 text-[17px] text-ink/80">{sub}</p> : null}
    </div>
  );
}

export function SubmitBar({ children }: { children: React.ReactNode }) {
  return <div className="sticky bottom-0 -mx-5 mt-2 bg-gradient-to-t from-chalk via-chalk to-chalk/0 px-5 pb-[max(16px,env(safe-area-inset-bottom))] pt-6">{children}</div>;
}
