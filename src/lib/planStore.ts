// Reading and writing a plan's stored JSON safely.
//
// Two things write to a plan: the browser (autosave of the student's answers)
// and background jobs (the AI review and the protocol). Without care they
// overwrite each other — an autosave that started before a job finished would
// put the plan back to "processing" and discard the result. Every write
// therefore goes through one read-modify-write under a row lock, and a save
// from the browser never touches the fields the server owns.

import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { type PlanData, SERVER_OWNED_KEYS, asPlanData } from "./steps";

/** A background job that has not reported back in this long is taken to have died. */
export const JOB_TIMEOUT_MS = 20 * 60 * 1000;

/**
 * Change a plan's stored JSON under a row lock, so that concurrent saves and
 * background jobs cannot overwrite each other. Returns null if the plan is gone.
 */
export async function updatePlanData(
  id: string,
  change: (current: PlanData) => PlanData,
  title?: string,
): Promise<{ id: string; updatedAt: Date } | null> {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Plan" WHERE id = ${id} FOR UPDATE`;
    if (!locked.length) return null;
    const plan = await tx.plan.findUnique({ where: { id } });
    if (!plan) return null;
    const next = change(asPlanData(plan.data));
    const saved = await tx.plan.update({
      where: { id },
      data: {
        ...(title ? { title } : {}),
        data: next as unknown as Prisma.InputJsonValue,
      },
    });
    return { id: saved.id, updatedAt: saved.updatedAt };
  });
}

/** Remove the fields only the server may write from something the browser sent. */
export function withoutServerFields(incoming: unknown): PlanData {
  const next: PlanData = { ...asPlanData(incoming) };
  for (const key of SERVER_OWNED_KEYS) delete next[key];
  return next;
}

/**
 * A save from the browser: everything the student edits is replaced, while the
 * AI's output and the state of the background jobs are kept as stored.
 */
export function applyClientSave(current: PlanData, incoming: unknown): PlanData {
  const next = withoutServerFields(incoming);
  const fields = next as Record<string, unknown>;
  for (const key of SERVER_OWNED_KEYS) {
    if (current[key] !== undefined) fields[key] = current[key];
  }
  return next;
}

/**
 * Report jobs that were left "processing" — by a server restart, a crash or a
 * lost connection — as failed, so the student can start them again instead of
 * waiting forever. Returns the same object when nothing is stale.
 */
export function settleStaleJobs(data: PlanData, updatedAt: Date, now = Date.now()): PlanData {
  const stale = (startedAt?: string) => {
    const started = startedAt ? Date.parse(startedAt) : updatedAt.getTime();
    return !Number.isFinite(started) || now - started > JOB_TIMEOUT_MS;
  };
  let out = data;
  if (data.finalizeStatus === "processing" && stale(data.finalizeStartedAt)) {
    out = {
      ...out,
      finalizeStatus: "error",
      finalizeError:
        "The review did not finish — the server may have restarted while it was running. Start it again.",
    };
  }
  if (data.protocolStatus === "processing" && stale(data.protocolStartedAt)) {
    out = {
      ...out,
      protocolStatus: "error",
      protocolError:
        "The protocol did not finish — the server may have restarted while it was being written. Generate it again.",
    };
  }
  return out;
}

/**
 * A plan's data as it should be shown: stale jobs are reported as failed, and
 * that is written back so the plan does not flip to "processing" again.
 */
export async function settledPlanData(plan: {
  id: string;
  data: unknown;
  updatedAt: Date;
}): Promise<PlanData> {
  const data = asPlanData(plan.data);
  const settled = settleStaleJobs(data, plan.updatedAt);
  if (settled !== data) {
    await updatePlanData(plan.id, (current) => settleStaleJobs(current, plan.updatedAt)).catch(() => null);
  }
  return settled;
}
