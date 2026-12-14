import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  getAnthropic,
  MODEL,
  DRAFT_SYSTEM_PROMPT,
  SECTION_DRAFT_SYSTEM_PROMPT,
} from "@/lib/anthropic";
import { describeAiError } from "@/lib/aiJobs";
import { aiDrafts, tooManyRequests } from "@/lib/limits";
import { buildPlanText } from "@/lib/planText";
import { coerce, describeField, parseAnswers, textOf } from "@/lib/aiAnswers";
import {
  STEPS,
  asPlanData,
  findField,
  hasValue,
  visibleFields,
  type FieldValue,
  type PlanData,
} from "@/lib/steps";

export const runtime = "nodejs";
export const maxDuration = 120;

// Guard rails: the plan travels in the request body (it may not be saved yet),
// so cap what we accept and how much of it reaches the model.
const MAX_BODY_CHARS = 400_000;
const MAX_CONTEXT_CHARS = 24_000;
const MAX_SECTION_QUESTIONS = 12;

/**
 * Draft an answer for one question, or for every unanswered question in a
 * section. The student asked for it explicitly — nothing here writes to the
 * plan, it only returns a suggestion the wizard applies locally (and which the
 * student can edit, undo, or remove like any other answer).
 */
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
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

  const raw = await req.text();
  if (raw.length > MAX_BODY_CHARS) {
    return NextResponse.json(
      { error: "This plan is too large to draft from." },
      { status: 413 },
    );
  }

  let body: { plan?: PlanData; stepId?: string; fieldKey?: string };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const stepId = body.stepId;
  if (!body.plan || typeof body.plan !== "object" || !stepId) {
    return NextResponse.json({ error: "Missing plan or step." }, { status: 400 });
  }
  const plan = asPlanData(body.plan);
  const step = STEPS.find((s) => s.id === stepId);
  if (!step) {
    return NextResponse.json({ error: "Unknown step." }, { status: 400 });
  }

  const client = getAnthropic();
  if (!client) {
    return NextResponse.json(
      { error: "Drafting is not configured (missing ANTHROPIC_API_KEY)." },
      { status: 503 },
    );
  }

  const context = buildPlanText(plan).slice(0, MAX_CONTEXT_CHARS);

  // ── Single question ──────────────────────────────────────────────────────
  if (body.fieldKey) {
    const field = findField(plan, stepId, body.fieldKey);
    if (!field) {
      return NextResponse.json({ error: "Unknown question." }, { status: 400 });
    }
    // Counted only now that the request is about to reach the AI.
    const allowed = aiDrafts.take(session.user.id);
    if (!allowed.ok) return tooManyRequests("AI drafts", allowed);
    try {
      const msg = await client.messages.create({
        model: MODEL,
        max_tokens: 2000,
        system: [
          {
            type: "text",
            text: DRAFT_SYSTEM_PROMPT,
            cache_control: { type: "ephemeral" },
          },
        ],
        messages: [
          {
            role: "user",
            content: [
              "The student's plan so far:",
              "",
              context || "(nothing filled in yet)",
              "",
              `Section: ${step.title} — ${step.blurb}`,
              "",
              "Draft an answer for this question:",
              describeField(field),
            ].join("\n"),
          },
        ],
      });
      if (msg.stop_reason === "refusal") {
        return NextResponse.json(
          { error: "The AI declined to draft this answer. Write it yourself, or change the plan and try again." },
          { status: 502 },
        );
      }
      if (msg.stop_reason === "max_tokens") {
        return NextResponse.json(
          { error: "The draft was cut off before it was finished. Try again." },
          { status: 502 },
        );
      }
      const text = textOf(msg.content);
      const value = coerce(field, text);
      if (value === null) {
        return NextResponse.json(
          { error: "The draft didn't fit this question. Try again." },
          { status: 502 },
        );
      }
      return NextResponse.json({ value });
    } catch (err) {
      return NextResponse.json(
        { error: describeAiError(err, "the draft") },
        { status: 502 },
      );
    }
  }

  // ── Whole section: only the questions still empty ─────────────────────────
  const answers = plan.answers?.[stepId] ?? {};
  const pending = visibleFields(plan, step)
    .filter((f) => !hasValue(answers[f.key]))
    .slice(0, MAX_SECTION_QUESTIONS);

  if (!pending.length) {
    return NextResponse.json({ values: {} });
  }

  const allowed = aiDrafts.take(session.user.id);
  if (!allowed.ok) return tooManyRequests("AI drafts", allowed);

  try {
    const msg = await client.messages.create({
      model: MODEL,
      max_tokens: 8000,
      system: [
        {
          type: "text",
          text: SECTION_DRAFT_SYSTEM_PROMPT,
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: [
        {
          role: "user",
          content: [
            "The student's plan so far:",
            "",
            context || "(nothing filled in yet)",
            "",
            `Section: ${step.title} — ${step.blurb}`,
            "",
            "Questions still to answer:",
            "",
            pending.map((f) => describeField(f)).join("\n\n"),
          ].join("\n"),
        },
      ],
    });

    if (msg.stop_reason === "refusal") {
      return NextResponse.json(
        { error: "The AI declined to draft this section. Fill it in yourself, or change the plan and try again." },
        { status: 502 },
      );
    }
    const parsed = parseAnswers(textOf(msg.content));
    const values: Record<string, FieldValue> = {};
    for (const field of pending) {
      const draft = parsed[field.key];
      if (draft === undefined) continue;
      const value = coerce(field, draft);
      if (value !== null) values[field.key] = value;
    }
    return NextResponse.json({ values });
  } catch (err) {
    return NextResponse.json(
      { error: describeAiError(err, "the draft") },
      { status: 502 },
    );
  }
}
