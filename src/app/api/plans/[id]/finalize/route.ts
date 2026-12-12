import { NextRequest, NextResponse, after } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getAnthropic, FINALIZE_SYSTEM_PROMPT } from "@/lib/anthropic";
import { describeAiError, generateDocument } from "@/lib/aiJobs";
import { reviewChecklist } from "@/lib/designPrompts";
import { aiReviews, tooManyRequests } from "@/lib/limits";
import type { RateDecision } from "@/lib/rateLimit";
import { settleStaleJobs, updatePlanData } from "@/lib/planStore";
import { buildPlanText, planFingerprint } from "@/lib/planText";
import type { PlanData } from "@/lib/steps";

export const runtime = "nodejs";
export const maxDuration = 300;

// Kick off the AI review/finalization for a plan in the background. Returns
// immediately with status "processing"; the AI result is written back to the
// plan when it completes, so the user can leave the page.
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const { id } = await params;

  const plan = await prisma.plan.findUnique({ where: { id } }).catch(() => null);
  if (!plan) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  if (plan.userId !== session.user.id) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const dbUser = await prisma.user
    .findUnique({ where: { id: session.user.id } })
    .catch(() => null);
  if (dbUser?.blocked) {
    return NextResponse.json(
      { error: "Your account is restricted to viewing existing plans." },
      { status: 403 },
    );
  }

  const client = getAnthropic();
  if (!client) {
    return NextResponse.json(
      { error: "AI review is not configured (missing ANTHROPIC_API_KEY)." },
      { status: 503 },
    );
  }

  // Claim the job and take the plan it will review in one locked step, so two
  // requests arriving together cannot both start a review.
  const userId = session.user.id;
  const job: { data?: PlanData; limited?: RateDecision } = {};
  const claimed = await updatePlanData(id, (current) => {
    const settled = settleStaleJobs(current, plan.updatedAt);
    // A review is already running: don't start a second one, just keep waiting.
    if (settled.finalizeStatus === "processing") return current;
    // Counted at the moment a review is actually started, so asking again
    // while one is running costs nothing.
    const allowed = aiReviews.take(userId);
    if (!allowed.ok) {
      job.limited = allowed;
      return current;
    }
    job.data = settled;
    return {
      ...settled,
      finalizeStatus: "processing",
      finalizeError: undefined,
      finalizeStartedAt: new Date().toISOString(),
    };
  }).catch((err) => {
    // The claim was not saved, so no review was started after all.
    if (job.data) aiReviews.refund(userId);
    throw err;
  });
  if (!claimed) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  if (job.limited) return tooManyRequests("AI reviews", job.limited);
  if (!job.data) {
    return NextResponse.json({ status: "processing" });
  }

  const planData = { ...job.data, title: plan.title };
  const reviewOf = planFingerprint(planData);
  const userPrompt = [
    "Here is the student's completed study plan (their selections and notes):",
    "",
    buildPlanText(planData),
    "",
    reviewChecklist(planData),
    "",
    "Review and finalize it as instructed.",
  ].join("\n");

  // Run the AI call after the response is sent. Railway runs a persistent
  // Node server, so this completes even though the client isn't waiting.
  after(async () => {
    try {
      const summary = await generateDocument(client, {
        system: FINALIZE_SYSTEM_PROMPT,
        prompt: userPrompt,
        maxTokens: 16000,
        what: "the review",
      });
      // Written under a lock, onto whatever the plan holds now, so edits made
      // while the AI was running are kept.
      await updatePlanData(id, (current) => ({
        ...current,
        summary,
        reviewOf,
        finalizedAt: new Date().toISOString(),
        finalizeStatus: "done",
        finalizeError: undefined,
      }));
    } catch (err) {
      console.error(`[finalize ${id}]`, err);
      const message = describeAiError(err, "the review");
      await updatePlanData(id, (current) => ({
        ...current,
        finalizeStatus: "error",
        finalizeError: message,
      })).catch(() => null);
    }
  });

  return NextResponse.json({ status: "processing" });
}
