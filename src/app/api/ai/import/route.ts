import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getAnthropic, MODEL, IMPORT_SYSTEM_PROMPT } from "@/lib/anthropic";
import { describeAiError } from "@/lib/aiJobs";
import { textOf } from "@/lib/aiAnswers";
import { aiImports, paperReadings, tooManyRequests } from "@/lib/limits";
import { MAX_PDF_BYTES, type ImportMode, importBase, looksLikePdf, paperQuestions } from "@/lib/paperImport";
import { type Ask, type Reply, PaperReadError, readPaper } from "@/lib/paperReader";
import type { Refusal } from "@/lib/readingGate";
import { asPlanData, emptyPlan, type PlanData } from "@/lib/steps";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_PLAN_CHARS = 400_000;
/**
 * The longest the whole reading may take. Hosts cut a request off after a
 * fixed time — five minutes on some — and a reading that ends with a message
 * is better than a connection that just drops. A paper is normally read in a
 * minute or two.
 */
const READ_TIMEOUT_MS = 4.5 * 60 * 1000;
/** How often something is sent while the AI is reading, so the connection is not taken for dead. */
const KEEP_ALIVE_MS = 15_000;

/**
 * Read an uploaded paper or protocol and answer the wizard's questions from
 * it, so the student starts from a study like the one they want to run.
 *
 * Like "Draft with AI", this writes nothing: it returns answers that the
 * wizard applies and marks as drafts for the student to check. The PDF is
 * passed to the AI and then forgotten.
 *
 * Reading takes a minute or more, so once the upload has been checked the
 * response is a stream of JSON lines: `{type:"stage"}` as the work moves on
 * and `{type:"ping"}` while it waits, then one `{type:"result"}` or
 * `{type:"error"}`.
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
  // Likewise one there is no room for just now, before it is taken into memory.
  const full = paperReadings.refusal(userId, Math.min(declared || 0, MAX_PDF_BYTES));
  if (full) return noRoom(full);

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
  if (!paperQuestions(base).length) {
    return NextResponse.json(
      { error: "Every question a paper could answer already has an answer in this plan. Choose to replace your answers if you want to start again from the paper." },
      { status: 400 },
    );
  }

  // Counted only now that the request is about to reach the AI.
  const reading = paperReadings.enter(userId, bytes.length);
  if ("refused" in reading) return noRoom(reading.refused);
  const allowed = aiImports.take(userId);
  if (!allowed.ok) {
    reading.leave();
    return tooManyRequests("papers read", allowed);
  }

  const pdf = bytes.toString("base64");
  const ask: Ask = (prompt, maxTokens, signal) => askAboutDocument(client, pdf, prompt, maxTokens, signal);
  const encoder = new TextEncoder();
  // Reading stops when the student cancels or leaves the page, or time runs out.
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort(), { once: true });
  if (req.signal.aborted) abort.abort();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (event: Record<string, unknown>) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
          open = false;
        }
      };
      let timedOut = false;
      const deadline = setTimeout(() => {
        timedOut = true;
        abort.abort();
      }, READ_TIMEOUT_MS);
      const keepAlive = setInterval(() => send({ type: "ping" }), KEEP_ALIVE_MS);
      try {
        const result = await readPaper(ask, base, {
          signal: abort.signal,
          onStage: (stage) => send({ type: "stage", stage }),
          retry: worthRetrying,
        });
        send({ type: "result", ...result });
      } catch (err) {
        if (timedOut) {
          send({
            type: "error",
            error:
              "Reading this document took too long, so it was stopped. Try again; if it happens again, upload only the pages that describe the methods and results.",
          });
        } else if (!abort.signal.aborted) {
          send({ type: "error", error: describeImportError(err) });
        }
      } finally {
        clearTimeout(deadline);
        clearInterval(keepAlive);
        reading.leave();
        if (open) {
          open = false;
          try {
            controller.close();
          } catch {
            // The browser has already gone.
          }
        }
      }
    },
    cancel() {
      abort.abort();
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

/** There is no room to read another document at the moment (see readingGate.ts). */
function noRoom(refusal: Refusal) {
  return refusal === "yours"
    ? NextResponse.json(
        { error: "Two papers are already being read for you. Wait for one of them to finish, then try again." },
        { status: 429, headers: { "Retry-After": "30" } },
      )
    : NextResponse.json(
        { error: "The site is reading several large documents at the moment. Try again in a minute." },
        { status: 503, headers: { "Retry-After": "60" } },
      );
}

/**
 * One request about the document. The document comes first and is cached, so
 * the later requests read it at a fraction of the cost of the first.
 */
async function askAboutDocument(
  client: Anthropic,
  pdf: string,
  prompt: string,
  maxTokens: number,
  signal: AbortSignal,
): Promise<Reply> {
  const stream = client.messages.stream(
    {
      model: MODEL,
      max_tokens: maxTokens,
      thinking: { type: "adaptive" },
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
            { type: "text", text: prompt },
          ],
        },
      ],
    },
    { timeout: READ_TIMEOUT_MS, signal },
  );
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") {
    throw new PaperReadError(
      "The AI declined to read this document. Start the plan by hand, or try a different paper.",
    );
  }
  // A reply that stopped anywhere but at its own end — at the length limit,
  // say — still holds every answer that was finished.
  return { text: textOf(msg.content), cutOff: msg.stop_reason !== "end_turn" };
}

/**
 * Whether a request that failed is worth making once more. Not when the fault
 * lies with the request itself (a PDF that cannot be opened, a document that
 * is too long) or with the site's key or its limits: the answer would be the
 * same. What is left are failures of the service, above all the ones that come
 * after a reply has begun, which nothing else retries.
 */
function worthRetrying(err: unknown): boolean {
  if (!(err instanceof Anthropic.APIError)) return true;
  if (err instanceof Anthropic.APIConnectionTimeoutError) return false;
  if (typeof err.status === "number") return err.status >= 500;
  // No status: the connection failed, or the error arrived part-way through the reply.
  return err.type === null || err.type === "overloaded_error" || err.type === "api_error";
}

/** A failure of the import as a message the student can act on. */
function describeImportError(err: unknown): string {
  if (err instanceof PaperReadError) return err.message;
  if (err instanceof Anthropic.APIError && !(err instanceof Anthropic.APIConnectionError)) {
    const status = err.status ?? 0;
    if (
      status === 413 ||
      /too long|too many tokens|context window|maximum of \d+ pdf pages|too large|exceeds? the/i.test(err.message)
    ) {
      return "That document is too long for the AI to read in one go. Upload the main article without its supplements, or only the pages that describe the methods.";
    }
    if (status === 400 && /pdf|document|password|encrypt/i.test(err.message)) {
      return "The AI could not open that PDF. It may be password-protected or damaged. Save a fresh copy (for example with Print → Save as PDF) and try again.";
    }
  }
  if (err instanceof Anthropic.APIError) {
    // A failure that arrives after the reply has begun carries no status code.
    if (err.status === undefined && (err.type === "overloaded_error" || err.type === "api_error")) {
      return "The AI service is temporarily overloaded or unavailable. Try again in a few minutes.";
    }
    return describeAiError(err, "reading the paper");
  }
  return "Something went wrong while reading the paper. Try again.";
}
