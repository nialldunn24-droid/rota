"use client";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/** Accessible dialog; renders as a bottom sheet on small screens (approved upsell pattern). */
export function Modal({ open, onOpenChange, title, description, children, trigger, className }: {
  open?: boolean; onOpenChange?: (o: boolean) => void; title: string; description?: React.ReactNode;
  children: React.ReactNode; trigger?: React.ReactNode; className?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <Dialog.Trigger asChild>{trigger}</Dialog.Trigger> : null}
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/50" />
        <Dialog.Content className={cn(
          "fixed z-50 bg-white text-ink shadow-xl",
          "inset-x-0 bottom-0 max-h-[90dvh] overflow-y-auto rounded-t-[22px] p-6 pb-[max(24px,env(safe-area-inset-bottom))]",
          "md:inset-auto md:left-1/2 md:top-1/2 md:w-[min(520px,92vw)] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-[22px]",
          className)}>
          <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-line md:hidden" aria-hidden />
          <div className="flex items-start justify-between gap-4">
            <Dialog.Title className="font-display text-2xl font-extrabold text-racing">{title}</Dialog.Title>
            <Dialog.Close className="-mr-2 -mt-1 grid size-11 place-items-center rounded-full hover:bg-mist" aria-label="Close"><X className="size-5" /></Dialog.Close>
          </div>
          {description ? <Dialog.Description className="mt-1 text-[15px] text-muted">{description}</Dialog.Description> : null}
          <div className="mt-5">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
