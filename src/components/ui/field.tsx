import * as React from "react";
import { cn } from "@/lib/utils";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(
    "min-h-12 w-full rounded-[12px] border-[1.5px] border-line-strong bg-white px-4 text-[17px] text-ink placeholder:text-muted",
    "aria-[invalid=true]:border-error disabled:bg-sand", className)} {...props} />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn("min-h-28 w-full rounded-[12px] border-[1.5px] border-line-strong bg-white px-4 py-3 text-[17px] text-ink placeholder:text-muted aria-[invalid=true]:border-error", className)} {...props} />
));
Textarea.displayName = "Textarea";

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...props }, ref) => (
  <select ref={ref} className={cn("min-h-12 w-full rounded-[12px] border-[1.5px] border-line-strong bg-white px-4 text-[17px] text-ink", className)} {...props} />
));
Select.displayName = "Select";

/** Label + control + hint/error, wired for screen readers. */
export function Field({ id, label, hint, error, children, className }: {
  id: string; label: React.ReactNode; hint?: React.ReactNode; error?: string | null; children: React.ReactElement<Record<string, unknown>>; className?: string;
}) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-[15px] font-semibold text-ink">{label}</label>
      {hint ? <p id={`${id}-hint`} className="text-sm text-muted">{hint}</p> : null}
      {React.cloneElement(children, { id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {error ? <p id={`${id}-error`} role="alert" className="text-sm font-semibold text-error">{error}</p> : null}
    </div>
  );
}

export function Checkbox({ id, label, className, ...props }: { id: string; label: React.ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label htmlFor={id} className={cn("flex min-h-12 cursor-pointer items-start gap-3 py-2 text-[15px] leading-snug", className)}>
      <input id={id} type="checkbox" className="mt-0.5 size-6 shrink-0 accent-racing" {...props} />
      <span>{label}</span>
    </label>
  );
}
