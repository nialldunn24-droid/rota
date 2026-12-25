export type JobStatus = "scheduled" | "in_progress" | "completed" | "skipped" | "failed" | "cancelled";

/** Allowed job state transitions. Mirrors the checks in the job functions. */
export const JOB_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  scheduled: ["in_progress", "completed", "skipped", "failed", "cancelled"],
  in_progress: ["completed", "failed"],
  completed: [],
  skipped: [],
  failed: ["scheduled"], // admin re-book of a failed visit creates a new schedule
  cancelled: [],
};

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return JOB_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: JobStatus, to: JobStatus): void {
  if (!canTransition(from, to)) throw new Error(`Job cannot move from ${from} to ${to}`);
}

export const FINISHED: readonly JobStatus[] = ["completed", "failed", "skipped", "cancelled"];
export function isFinished(s: JobStatus): boolean {
  return FINISHED.includes(s);
}

export const STATUS_LABEL: Record<JobStatus, string> = {
  scheduled: "Scheduled", in_progress: "In progress", completed: "Completed",
  skipped: "Skipped", failed: "Failed", cancelled: "Cancelled",
};
