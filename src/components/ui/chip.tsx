import { STAGE_LABEL, type Stage } from "@/lib/domain/services";
import { cn } from "@/lib/utils";

const TONES = {
  scheduled: "bg-[#DCEFE3] text-[#14532D]",
  in_progress: "bg-zest text-racing",
  completed: "bg-[#D8EFE0] text-[#14532D]",
  skipped: "bg-[#FBE8C8] text-[#7A4A00]",
  failed: "bg-[#F9DEDC] text-[#8C1D18]",
  cancelled: "bg-skeleton text-[#3b4540]",
  waitlist: "bg-skeleton text-[#3b4540]",
  neutral: "bg-sand text-ink",
  dark: "bg-racing text-white",
} as const;
export type ChipTone = keyof typeof TONES;

const LABELS: Record<string, [string, ChipTone]> = {
  scheduled: ["Scheduled", "scheduled"], in_progress: ["In progress", "in_progress"], completed: ["Completed", "completed"],
  skipped: ["Skipped", "skipped"], failed: ["Couldn't access", "failed"], cancelled: ["Cancelled", "cancelled"],
  active: ["Active", "completed"], paused: ["Paused", "skipped"], past_due: ["Payment issue", "failed"],
  pending_mandate: ["Awaiting Direct Debit", "skipped"], waitlist: ["Waitlist", "waitlist"], planned: ["Planned", "scheduled"],
  confirmed: ["Paid", "completed"], paid_out: ["Paid", "completed"], submitted: ["Processing", "scheduled"], pending: ["Pending", "scheduled"],
  charged_back: ["Charged back", "failed"], available: ["Available", "completed"], transferred: ["Paid", "completed"],
  transferring: ["Paying", "in_progress"], reversed: ["Reversed", "failed"], created: ["Sent", "completed"], paid: ["Paid", "completed"],
  approved: ["Approved", "completed"], applicant: ["Applicant", "skipped"], suspended: ["Suspended", "failed"], draft: ["Draft", "neutral"],
  sending: ["Sending", "in_progress"], sent: ["Sent", "completed"], awaiting_payment: ["Awaiting payment", "skipped"],
  in_transit: ["In transit", "in_progress"], requested: ["Waiting for a partner", "skipped"], open: ["Open", "skipped"], unmatched: ["No partner yet", "failed"],
  unfilled: ["No partner found", "cancelled"], accepted: ["Accepted", "completed"], offered: ["Offered", "in_progress"], declined: ["Declined", "cancelled"], expired: ["Expired", "cancelled"],
  withdrawn: ["Withdrawn", "cancelled"], verified: ["Verified", "completed"], rejected: ["Not accepted", "failed"], resolved: ["Resolved", "completed"], published: ["Published", "completed"],
  hidden: ["Hidden", "cancelled"], refunded: ["Refunded", "neutral"], new: ["New", "in_progress"], awaiting_customer: ["Customer to pay", "skipped"], closed: ["Closed", "cancelled"], succeeded: ["Refunded", "completed"], review: ["Review", "skipped"],
};

export function Chip({ tone = "neutral", children, className }: { tone?: ChipTone; children: React.ReactNode; className?: string }) {
  return <span className={cn("inline-flex min-h-7 items-center rounded-full px-3 text-[13px] font-semibold whitespace-nowrap", TONES[tone], className)}>{children}</span>;
}

/** A status chip from a database enum value. Colour is never the only signal: the text says it. */
export function StatusChip({ status, className }: { status: string; className?: string }) {
  const [label, tone] = LABELS[status] ?? [status.replace(/_/g, " "), "neutral" as ChipTone];
  return <Chip tone={tone} className={className}>{label}</Chip>;
}

const STAGE_TONE: Record<Stage, ChipTone> = { finding: "skipped", action: "in_progress", confirmed: "completed", active: "completed", paused: "skipped", past_due: "failed", completed: "completed", cancelled: "cancelled", unfilled: "cancelled" };
export function StageChip({ stage }: { stage: Stage }) { return <Chip tone={STAGE_TONE[stage]}>{STAGE_LABEL[stage]}</Chip>; }

/** A request as its partner sees it. "Confirmed" here means the booking, so it must not reuse the payment labels. */
const PARTNER_STAGE = { new: ["New", "in_progress"], awaiting_customer: ["Waiting for customer", "skipped"], confirmed: ["Confirmed", "completed"], completed: ["Completed", "completed"], cancelled: ["Cancelled", "cancelled"], closed: ["Closed", "cancelled"] } as const satisfies Record<string, readonly [string, ChipTone]>;
export function PartnerStageChip({ stage }: { stage: keyof typeof PARTNER_STAGE }) { const [label, tone] = PARTNER_STAGE[stage]; return <Chip tone={tone}>{label}</Chip>; }
