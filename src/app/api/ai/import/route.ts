import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getAnthropic, MODEL, IMPORT_SYSTEM_PROMPT } from "@/lib/anthropic";
import { AiJobError, describeAiError } from "@/lib/aiJobs";
import { textOf } from "@/lib/aiAnswers";
import { aiImports, tooManyRequests } from "@/lib/limits";
import { buildPlanText } from "@/lib/planText";
import {
  MAX_PDF_BYTES,
  type ImportMode,
  type ImportedAnswers,
  applyImportAnswers,
  countImported,
  describeQuestions,
  frameQuestions,
  importBase,
  looksLikePdf,
  openQuestions,
  parseTag,
  pruneImported,
} from "@/lib/paperImport";
import { asPlanData, emptyPlan, type PlanData } from "@/lib/steps";

export const runtime = "nodejs";
export const maxDuration = 600;

const MAX_PLAN_CHARS = 400_000;
const MAX_CONTEXT_CHARS = 24_000;
const REQUEST_TIMEOUT_MS = 8 * 60 * 1000;

/**
 * Read an uploaded paper or protocol and answer the wizard's questions from
 * it, so the student starts from a study like the one they want to run.
 *
 * Like "Draft with AI", this writes nothing: it returns answers that the
 * wizard applies and marks as drafts for the student to check.
 *
 * Reading takes a minute or more, so once the upload has been checked the
 * response is a stream of JSON lines: `{type:"stage"}` as the work moves on,
 * then one `{type:"result"}` or `{type:"error"}`.
 */
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const userId = session.user.id;

  const dbUser = await prisma.user.findUnique({ where: { id: userId } }).catch(() => null);
  if (dbUser?.blocked) {
    return NextResponse.json(
      { error: "Your account is restricted to viewing existing plans." },
      { status: 403 },
    );
  }

  // Refuse an oversized upload before reading it, where the browser says how big it is.
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_PDF_BYTES + MAX_PLAN_CHARS * 4) return tooLarge();

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "The upload could not be read. Try again." }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "Choose a PDF file to read." }, { status: 400 });
  }
  if (file.size > MAX_PDF_BYTES) return tooLarge();
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!looksLikePdf(bytes)) {
    return NextResponse.json(
      { error: "That file is not a PDF. Save or export the paper as a PDF and upload that." },
      { status: 415 },
    );
  }

  let plan: PlanData = emptyPlan();
  const rawPlan = form.get("plan");
  if (typeof rawPlan === "string" && rawPlan) {
    if (rawPlan.length > MAX_PLAN_CHARS) {
      return NextResponse.json({ error: "This plan is too large to add a paper to." }, { status: 413 });
    }
    try {
      plan = asPlanData(JSON.parse(rawPlan));
    } catch {
      return NextResponse.json({ error: "Invalid plan." }, { status: 400 });
    }
  }
  const mode: ImportMode = form.get("mode") === "replace" ? "replace" : "blank";

  const client = getAnthropic();
  if (!client) {
    return NextResponse.json(
      { error: "Reading papers is not configured (missing ANTHROPIC_API_KEY)." },
      { status: 503 },
    );
  }

  const base = importBase(plan, mode);
  if (!openQuestions(base).length) {
    return NextResponse.json(
      { error: "Every question in this plan already has an answer. Choose to replace your answers if you want to start again from the paper." },
      { status: 400 },
    );
  }

  // Counted only now that the request is about to reach the AI.
  const allowed = aiImports.take(userId);
  if (!allowed.ok) return tooManyRequests("papers read", allowed);

  const pdf = bytes.toString("base64");
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) =>
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      try {
        const result = await readPaper(client, pdf, base, (stage) => send({ type: "stage", stage }));
        send({ type: "result", ...result });
      } catch (err) {
        send({ type: "error", error: describeImportError(err) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

function tooLarge() {
  return NextResponse.json(
    {
      error: `That PDF is too large to read (the limit is ${Math.round(MAX_PDF_BYTES / 1024 / 1024)} MB). Upload the article without its supplements, or a compressed copy.`,
    },
    { status: 413 },
  );
}

interface ImportResult {
  /** A working title for the new plan. */
  title: string;
  /** The document that was read, as a short citation. */
  source: string;
  answers: ImportedAnswers;
  paper: number;
  suggested: number;
}

async function readPaper(
  client: Anthropic,
  pdf: string,
  base: PlanData,
  onStage: (stage: "framing" | "answering") => void,
): Promise<ImportResult> {
  let plan = base;
  let imported: ImportedAnswers = {};

  // ── Pass 1: what kind of study is this? ───────────────────────────────────
  onStage("framing");
  const frame = frameQuestions(plan);
  const first = await ask(client, pdf, 8000, [
    "Start by identifying the document and framing its study.",
    "",
    "Output these two tags first:",
    "<source>a short citation of the document: first author et al., year, title, journal or registry</source>",
    "<title>a working title of at most 12 words for a new study of the same kind, naming the population, the intervention or exposure and the outcome</title>",
    "",
    "If the document is not a research article, preprint or study protocol, or it does not describe a study or a review that could be planned (for example it is an invoice, a slide deck or an empty scan), output only <unusable>one sentence saying what the document is</unusable> and stop.",
    ...(frame.length
      ? ["", "Then answer these questions, which decide what else the wizard asks:", "", describeQuestions(frame)]
      : []),
  ]);
  const unusable = parseTag(first, "unusable");
  if (unusable) {
    throw new AiJobError(
      `This does not look like a study that a plan can be started from. ${unusable} Upload a research article or a study protocol.`,
    );
  }
  ({ plan, imported } = applyImportAnswers(plan, frame, first, imported));
  ({ plan, imported } = pruneImported(plan, imported));

  // ── Pass 2: every question that applies to that study ─────────────────────
  onStage("answering");
  const open = openQuestions(plan);
  if (open.length) {
    const second = await ask(client, pdf, 32000, [
      "The wizard so far, which your answers must agree with:",
      "",
      buildPlanText(plan).slice(0, MAX_CONTEXT_CHARS),
      "",
      "Now answer every one of the questions below for the study in the document.",
      "",
      describeQuestions(open),
    ]);
    ({ plan, imported } = applyImportAnswers(plan, open, second, imported));
    ({ plan, imported } = pruneImported(plan, imported));
  }

  const counts = countImported(imported);
  if (counts.paper + counts.suggested === 0) {
    throw new AiJobError(
      "Nothing in that document could be turned into answers. If it is a scan, check that the pages are legible, then try again.",
    );
  }
  return {
    title: parseTag(first, "title").slice(0, 200),
    source: parseTag(first, "source").slice(0, 400),
    answers: imported,
    ...counts,
  };
}

/**
 * One pass over the document. The document comes first and is cached, so the
 * second pass reads it at a fraction of the cost of the first.
 */
async function ask(client: Anthropic, pdf: string, maxTokens: number, prompt: string[]): Promise<string> {
  const stream = client.messages.stream(
    {
      model: MODEL,
      max_tokens: maxTokens,
      system: IMPORT_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "document",
              source: { type: "base64", media_type: "application/pdf", data: pdf },
              cache_control: { type: "ephemeral" },
            },
            { type: "text", text: prompt.join("\n") },
          ],
        },
      ],
    },
    { timeout: REQUEST_TIMEOUT_MS },
  );
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") {
    throw new AiJobError(
      "The AI declined to read this document. Start the plan by hand, or try a different paper.",
    );
  }
  // A reply cut off at the limit still holds every answer that was finished.
  return textOf(msg.content);
}

/** A failure of the import as a message the student can act on. */
function describeImportError(err: unknown): string {
  if (err instanceof Anthropic.APIError && !(err instanceof Anthropic.APIConnectionError)) {
    const status = err.status ?? 0;
    if (status === 413 || /too long|too many tokens|context window|maximum of \d+ pdf pages|too large/i.test(err.message)) {
      return "That document is too long for the AI to read in one go. Upload the main article without its supplements, or only the pages that describe the methods.";
    }
    if (status === 400 && /pdf|document|password|encrypt/i.test(err.message)) {
      return "The AI could not open that PDF. It may be password-protected or damaged. Save a fresh copy (for example with Print → Save as PDF) and try again.";
    }
  }
  if (err instanceof AiJobError || err instanceof Anthropic.APIError) {
    return describeAiError(err, "reading the paper");
  }
  return "Something went wrong while reading the paper. Try again.";
}
