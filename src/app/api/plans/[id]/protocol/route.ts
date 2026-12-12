import { NextRequest, NextResponse, after } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getAnthropic, PROTOCOL_SYSTEM_PROMPT } from "@/lib/anthropic";
import { describeAiError, generateDocument } from "@/lib/aiJobs";
import { protocolOutline } from "@/lib/designPrompts";
import { aiProtocols, tooManyRequests } from "@/lib/limits";
import type { RateDecision } from "@/lib/rateLimit";
import { settleStaleJobs, updatePlanData } from "@/lib/planStore";
import { buildPlanText, protocolFingerprint } from "@/lib/planText";
import type { PlanData } from "@/lib/steps";

export const runtime = "nodejs";
export const maxDuration = 300;

// Generate the full study protocol from the plan plus the AI-finalized review.
// Like the review itself this runs in the background: the document is long, and
// the student shouldn't have to keep the tab open.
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
      { error: "Protocol generation is not configured (missing ANTHROPIC_API_KEY)." },
      { status: 503 },
    );
  }

  // Claim the job and take the plan and review it will be written from in one
  // locked step, so two requests arriving together cannot both start one.
  const userId = session.user.id;
  const job: {
    data?: PlanData;
    refused?: "noReview" | "reviewRunning";
    limited?: RateDecision;
  } = {};
  const claimed = await updatePlanData(id, (current) => {
    const settled = settleStaleJobs(current, plan.updatedAt);
    if (!settled.summary) {
      job.refused = "noReview";
      return current;
    }
    // A protocol written while the review is being redone would be out of date at once.
    if (settled.finalizeStatus === "processing") {
      job.refused = "reviewRunning";
      return current;
    }
    // A protocol is already being written: don't start a second one.
    if (settled.protocolStatus === "processing") return current;
    // Counted at the moment a protocol is actually started, so asking again
    // while one is being written costs nothing.
    const allowed = aiProtocols.take(userId);
    if (!allowed.ok) {
      job.limited = allowed;
      return current;
    }
    job.data = settled;
    return {
      ...settled,
      protocolStatus: "processing",
      protocolError: undefined,
      protocolStartedAt: new Date().toISOString(),
    };
  }).catch((err) => {
    // The claim was not saved, so no protocol was started after all.
    if (job.data) aiProtocols.refund(userId);
    throw err;
  });
  if (!claimed) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  if (job.limited) return tooManyRequests("protocols", job.limited);
  if (job.refused === "noReview") {
    return NextResponse.json(
      { error: "Run the AI review first — the protocol is written from it." },
      { status: 400 },
    );
  }
  if (job.refused === "reviewRunning") {
    return NextResponse.json(
      { error: "The AI review is still running. Generate the protocol when it has finished." },
      { status: 409 },
    );
  }
  if (!job.data) {
    return NextResponse.json({ status: "processing" });
  }

  const data = job.data;
  const summary = data.summary ?? "";
  const planData = { ...data, title: plan.title };
  const protocolOf = protocolFingerprint(planData, summary);
  const userPrompt = [
    "The student's study plan (their selections and notes):",
    "",
    buildPlanText(planData),
    "",
    "The finalized review of that plan, which supersedes the selections wherever it corrected them:",
    "",
    summary,
    "",
    "The outline to follow:",
    "",
    protocolOutline(planData),
    "",
    "Write the full study protocol as instructed.",
  ].join("\n");

  after(async () => {
    try {
      const protocol = await generateDocument(client, {
        system: PROTOCOL_SYSTEM_PROMPT,
        prompt: userPrompt,
        maxTokens: 32000,
        what: "the protocol",
      });
      // Written under a lock, onto whatever the plan holds now, so edits made
      // while the AI was writing are kept.
      await updatePlanData(id, (current) => ({
        ...current,
        protocol,
        protocolOf,
        protocolAt: new Date().toISOString(),
        protocolStatus: "done",
        protocolError: undefined,
      }));
    } catch (err) {
      console.error(`[protocol ${id}]`, err);
      const message = describeAiError(err, "the protocol");
      await updatePlanData(id, (current) => ({
        ...current,
        protocolStatus: "error",
        protocolError: message,
      })).catch(() => null);
    }
  });

  return NextResponse.json({ status: "processing" });
}
