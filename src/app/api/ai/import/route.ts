import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getAnthropic, MODEL, IMPORT_SYSTEM_PROMPT } from "@/lib/anthropic";
import { describeAiError } from "@/lib/aiJobs";
import { textOf } from "@/lib/aiAnswers";
import { aiImports, paperReadings, tooManyRequests } from "@/lib/limits";
import { MAX_PDF_BYTES, type ImportMode, importBase, looksLikePdf, paperQuestions } from "@/lib/paperImport";
import { type Ask, type Asked, type Reply, PaperReadError, readPaper } from "@/lib/paperReader";
import type { Refusal } from "@/lib/readingGate";
import { asPlanData, emptyPlan, type PlanData } from "@/lib/steps";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_PLAN_CHARS = 400_000;
/** The most an upload may hold: the largest PDF, the plan sent with it, and the form's own framing. */
const MAX_UPLOAD_BYTES = MAX_PDF_BYTES + MAX_PLAN_CHARS * 4 + 64 * 1024;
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

  // The database has the last word on a restricted account; if it cannot be
  // asked, what the session recorded at sign-in stands.
  const dbUser = await prisma.user.findUnique({ where: { id: userId } }).catch(() => null);
  if (dbUser ? dbUser.blocked : session.user.blocked) {
    return NextResponse.json(
      { error: "Your account is restricted to viewing existing plans." },
      { status: 403 },
    );
  }

  const client = getAnthropic();
  if (!client) {
    return NextResponse.json(
      { error: "Reading papers is not configured (missing ANTHROPIC_API_KEY)." },
      { status: 503 },
    );
  }

  // Everything that can turn the request down without the upload is checked
  // before the upload is read: its size, where the browser gives it…
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_UPLOAD_BYTES) return tooLarge();
  // …whether this person has read their fill of papers for now…
  const limited = aiImports.check(userId);
  if (!limited.ok) return tooManyRequests("papers read", limited);
  // …and whether there is room for another document. The room is taken here,
  // at the size the browser gives (the largest allowed, if it gives none), so
  // that uploads arriving together cannot all be read into memory first. It is
  // given back however the request ends.
  const reading = paperReadings.enter(userId, declared > 0 ? Math.min(declared, MAX_PDF_BYTES) : MAX_PDF_BYTES);
  if ("refused" in reading) return noRoom(reading.refused);
  let prepared: Prepared | Response;
  try {
    prepared = await prepare(req, userId);
  } catch (err) {
    reading.leave();
    throw err;
  }
  if (prepared instanceof Response) {
    reading.leave();
    return prepared;
  }
  // From here the reading itself gives the room back, when it ends.
  return respond(req, client, prepared, reading.leave);
}

/** What a reading needs, once the upload has been checked. */
interface Prepared {
  /** The document, as it is sent to the AI. */
  pdf: string;
  /** The plan the import starts from. */
  base: PlanData;
}

/**
 * The upload as a form, read no further than an upload can go. This route is
 * left out of the sign-in middleware, which would hold every upload to any
 * page in memory before knowing who sent it (see middleware.ts), so nothing
 * else bounds what is read here; and a body sent in chunks gives no size in
 * advance.
 */
async function readForm(req: NextRequest): Promise<FormData | "too large" | null> {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_UPLOAD_BYTES) {
        reader.cancel().catch(() => {});
        return "too large";
      }
      chunks.push(value);
    }
    const body = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      body.set(chunk, at);
      at += chunk.byteLength;
    }
    chunks.length = 0;
    const type = req.headers.get("content-type") ?? "";
    return await new Response(body, { headers: { "content-type": type } }).formData();
  } catch {
    return null;
  }
}

/** Read and check the upload: what the reading needs, or the response that turns the request down. */
async function prepare(req: NextRequest, userId: string): Promise<Prepared | Response> {
  const form = await readForm(req);
  if (form === "too large") return tooLarge();
  if (!form) {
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

  // A plan that is not shaped like one makes the questions impossible to work out.
  let base: PlanData;
  let open: number;
  try {
    base = importBase(plan, mode);
    open = paperQuestions(base).length;
  } catch {
    return NextResponse.json({ error: "Invalid plan." }, { status: 400 });
  }
  if (!open) {
    return NextResponse.json(
      { error: "Every question a paper could answer already has an answer in this plan. Choose to replace your answers if you want to start again from the paper." },
      { status: 400 },
    );
  }

  // Counted only now that the request is about to reach the AI.
  const allowed = aiImports.take(userId);
  if (!allowed.ok) return tooManyRequests("papers read", allowed);

  return { pdf: bytes.toString("base64"), base };
}

/** Read the document, sending word of how it goes as a stream of JSON lines. */
function respond(req: NextRequest, client: Anthropic, { pdf, base }: Prepared, leave: () => void): Response {
  const ask: Ask = (prompt, maxTokens, signal, what) => askAboutDocument(client, pdf, prompt, maxTokens, signal, what);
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
          console.error("[import] stopped at the time limit");
          send({
            type: "error",
            error:
              "Reading this document took too long, so it was stopped. Try again; if it happens again, upload only the pages that describe the methods and results.",
          });
        } else if (!abort.signal.aborted) {
          // Failed requests have been logged where they failed; this is anything else.
          if (!(err instanceof PaperReadError) && !(err instanceof Anthropic.APIError)) console.error("[import]", err);
          send({ type: "error", error: describeImportError(err) });
        }
      } finally {
        clearTimeout(deadline);
        clearInterval(keepAlive);
        leave();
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
  what: Asked,
): Promise<Reply> {
  const started = Date.now();
  const seconds = () => ((Date.now() - started) / 1000).toFixed(1);
  let msg: Anthropic.Message;
  try {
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
    msg = await unlessStopped(stream.finalMessage(), signal);
  } catch (err) {
    // A request stopped on purpose is not a failure. The others are recorded
    // here, because not every one ends the reading: the calculator's is given
    // up quietly, and one that is made again may succeed.
    if (!signal.aborted) console.error(`[import] ${what} failed after ${seconds()} s: ${brief(err)}`);
    throw err;
  }
  // What each request cost, and whether it read the document from the cache:
  // a request that did not pays for the whole document again.
  const u = msg.usage;
  console.info(
    `[import] ${what}: ${u.input_tokens} tokens in, ${u.cache_read_input_tokens ?? 0} read from the cache, ${u.cache_creation_input_tokens ?? 0} written to it, ${u.output_tokens} out, ${msg.stop_reason}, ${seconds()} s`,
  );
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
 * The outcome of a request, or a rejection the moment the reading is stopped.
 * The SDK does not notice a stop while it waits between its own tries, which
 * can be most of a minute: the reading must not be held up, with the document
 * in memory and the person's place taken, until it does.
 */
function unlessStopped<T>(request: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new Anthropic.APIUserAbortError());
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    const done = () => signal.removeEventListener("abort", stop);
    request.then(
      (value) => {
        done();
        resolve(value);
      },
      (err) => {
        done();
        reject(err);
      },
    );
  });
}

/** A failure in a line for the log: what kind, and the service's reference for it. No part of the document. */
function brief(err: unknown): string {
  if (err instanceof Anthropic.APIError) {
    return [err.status ?? "no status", err.type, err.requestID, err.message.slice(0, 300)]
      .filter((part) => part !== null && part !== undefined && part !== "")
      .join(" · ");
  }
  return err instanceof Error ? `${err.name}: ${err.message.slice(0, 300)}` : String(err).slice(0, 300);
}

/**
 * Whether a request that failed is worth making once more. Only when the
 * failure came after the reply had begun, which nothing else retries. What
 * fails before that has had further tries already, from the SDK (a busy or
 * failing service, a connection that will not open), or would fail the same
 * way again: a PDF that cannot be opened, a document that is too long, the
 * site's key or its limits.
 */
function worthRetrying(err: unknown): boolean {
  // Not an error from the service: the reply broke off part-way.
  if (!(err instanceof Anthropic.APIError)) return true;
  if (typeof err.status === "number" || err instanceof Anthropic.APIConnectionError) return false;
  // An error sent in the middle of a reply carries no status, only its type.
  return err.type === null || err.type === "overloaded_error" || err.type === "api_error";
}

/** A failure of the import as a message the student can act on. */
function describeImportError(err: unknown): string {
  if (err instanceof PaperReadError) return err.message;
  if (err instanceof Anthropic.APIError && !(err instanceof Anthropic.APIConnectionError)) {
    const status = err.status ?? 0;
    // Only a request the service turned down for what was in it: a limit on
    // the site's own use of the service "would exceed" something too.
    if (
      status === 413 ||
      (status === 400 &&
        /too long|too many tokens|context window|maximum of \d+ pdf pages|too large|exceeds? the/i.test(err.message))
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
