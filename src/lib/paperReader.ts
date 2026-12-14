// Reading a paper from start to finish: which requests are made of the
// document, in what order, and what becomes of the replies.
//
// The requests themselves are sent by the caller (the import route), which
// passes in `ask`. That keeps the order of play here, where it can be tested
// without an AI: a first request that frames the study, then the wizard's
// questions and the sample-size calculator side by side — and the calculator
// once more, in the rare case that the answers change which calculation fits.
// A request that fails is made a second time before anything is given up.

import { type CalcRequest, type ImportedCalc, calcFitsPlan, calcRequest, readCalcAnswers } from "./paperCalc";
import {
  type ImportedAnswers,
  type PaperImportResult,
  applyImportAnswers,
  countImported,
  frameQuestions,
  paperQuestions,
  parseTag,
  pruneImported,
} from "./paperImport";
import { type Settled, answersPrompt, calcPrompt, framePrompt } from "./paperPrompts";
import type { PlanData } from "./steps";

export interface Reply {
  text: string;
  /** The reply ran into its length limit before it was finished. */
  cutOff: boolean;
}

/** What a request is for. */
export type Asked = "framing" | "answers" | "calculator";

/** Put one request about the document to the AI. */
export type Ask = (prompt: string, maxTokens: number, signal: AbortSignal, what: Asked) => Promise<Reply>;

export type ReadStage = "framing" | "answering";

/** A failure with a message written for the person using the site. */
export class PaperReadError extends Error {}

/**
 * The room given to each reply, thinking included. The answers themselves are
 * far shorter; a reply that still runs out is used as far as it got.
 */
export const FRAME_TOKENS = 16_000;
export const ANSWERS_TOKENS = 40_000;
export const CALC_TOKENS = 16_000;

export interface ReadOptions {
  /** Stops the reading: the student cancelled, left the page, or time ran out. */
  signal: AbortSignal;
  onStage?: (stage: ReadStage) => void;
  /**
   * How long to go on waiting for the calculator's numbers once the answers
   * are in, in milliseconds. The two are asked for together and the
   * calculator's reply is much the shorter, so it has normally long arrived.
   */
  calcGraceMs?: number;
  /**
   * Whether a request that failed with this error is worth making once more.
   * Yes unless told otherwise; a refusal and a reading that has been stopped
   * are never asked again.
   */
  retry?: (err: unknown) => boolean;
}

/** The outcome of a promise, or null if it fails, takes longer than `ms`, or the reading is stopped. */
function within<T>(promise: Promise<T>, ms: number, signal: AbortSignal): Promise<T | null> {
  return new Promise((resolve) => {
    const finish = (value: T | null) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      resolve(value);
    };
    const stop = () => finish(null);
    const timer = setTimeout(stop, ms);
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    promise.then(finish, stop);
  });
}

function answerCount(imported: ImportedAnswers): number {
  const { paper, suggested } = countImported(imported);
  return paper + suggested;
}

/**
 * A line of the first reply that the later requests are told, or "" if it says
 * nothing. It is passed on as a quoted label, so it is kept short and free of
 * the characters that would end the quotation or open a tag.
 */
function settledTag(reply: string, tag: string): string {
  const text = parseTag(reply, tag)
    .replace(/["“”<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
  // "None", "not applicable": the absence of one, written out.
  return /^(?:none|n\/?a|not applicable|unknown|no (?:primary )?outcome|no groups?(?: (?:are )?compared)?|[-–—?]+)[.!]?$/i.test(text)
    ? ""
    : text;
}

/** The calculator as a reply fills it in — or null, whatever it is about the reply that defeats it. */
function calcFrom(plan: PlanData, request: CalcRequest, reply: Reply | null): ImportedCalc | null {
  if (!reply) return null;
  try {
    return readCalcAnswers(plan, request, reply.text);
  } catch {
    return null;
  }
}

/**
 * Read a document into a plan. `base` is the plan the import starts from (see
 * importBase): the student's answers in it are kept, and only what is still
 * open is asked. Nothing is saved; the answers are returned for the wizard to
 * apply as drafts.
 */
export async function readPaper(askOnce: Ask, base: PlanData, options: ReadOptions): Promise<PaperImportResult> {
  const { signal, onStage, calcGraceMs = 20_000, retry = () => true } = options;
  let plan = base;
  let imported: ImportedAnswers = {};

  // A reply takes a minute or so to arrive, and the service can fail part-way
  // through it. One more try is cheap — the document has been read already and
  // is cached — and saves the student from starting the whole reading again.
  const ask: Ask = async (prompt, maxTokens, sig, what) => {
    try {
      return await askOnce(prompt, maxTokens, sig, what);
    } catch (err) {
      if (sig.aborted || err instanceof PaperReadError || !retry(err)) throw err;
      return askOnce(prompt, maxTokens, sig, what);
    }
  };

  // ── First: what kind of study is this? ────────────────────────────────────
  onStage?.("framing");
  const frame = frameQuestions(plan);
  const first = await ask(framePrompt(plan, frame), FRAME_TOKENS, signal, "framing");
  const unusable = parseTag(first.text, "unusable");
  if (unusable) {
    // What the AI says the document is helps the student see what went wrong,
    // but they are the AI's words about a document nobody has vetted: they are
    // shown as a quotation, short, and without anything that reads as a link.
    const said = unusable
      .replace(/\s+/g, " ")
      .replace(/\b(?:https?:\/\/|www\.)\S+/gi, "")
      .replace(/["“”]/g, "")
      .trim()
      .slice(0, 200);
    throw new PaperReadError(
      `A plan cannot be started from this document.${said ? ` The AI describes it as: “${said}”` : ""} Upload a research article, a study protocol or another account of a study.`,
    );
  }
  ({ plan, imported } = applyImportAnswers(plan, frame, first.text, imported));
  ({ plan, imported } = pruneImported(plan, imported));
  // The requests that follow are made apart from each other. What the first
  // one names as the outcome and the comparison keeps them on the same study.
  const settled: Settled = {
    outcome: settledTag(first.text, "outcome"),
    groups: settledTag(first.text, "groups"),
  };

  // ── Then, side by side: every question that applies to that study, and the
  //    inputs of the sample-size calculation that fits it ────────────────────
  onStage?.("answering");
  const framed = plan;
  const request = calcRequest(framed);
  // The calculator is a bonus: if its request fails, the answers still stand.
  // It is stopped if the answers fail or the reading is stopped.
  const side = new AbortController();
  const stopSide = () => side.abort();
  signal.addEventListener("abort", stopSide, { once: true });
  if (signal.aborted) stopSide();
  const calcReply: Promise<Reply | null> = request
    ? ask(calcPrompt(framed, request, settled), CALC_TOKENS, side.signal, "calculator").catch(() => null)
    : Promise.resolve(null);

  let incomplete = false;
  let calc: ImportedCalc | null = null;
  try {
    // One round answers everything, as a rule. A second is needed when the
    // first was cut short or came back with no answers at all (then what is
    // still open is asked again), or when it settled something the framing
    // had left open and so brought further questions into the plan.
    const asked = new Set<string>();
    const framedCount = answerCount(imported);
    let cutOff = false;
    let emptyHanded = false;
    for (let round = 0; round < 2; round++) {
      const open = paperQuestions(plan);
      const questions = round === 0 || incomplete ? open : open.filter((q) => !asked.has(q.id));
      if (!questions.length) break;
      for (const q of questions) asked.add(q.id);
      const had = answerCount(imported);
      let reply: Reply;
      try {
        reply = await ask(answersPrompt(plan, questions, settled), ANSWERS_TOKENS, signal, "answers");
      } catch (err) {
        // With the first round's answers in hand, a second round that fails
        // costs only what it would have added.
        if (had === framedCount) throw err;
        incomplete = true;
        break;
      }
      ({ plan, imported } = applyImportAnswers(plan, questions, reply.text, imported));
      ({ plan, imported } = pruneImported(plan, imported));
      const gained = answerCount(imported) > had;
      // The first round asks dozens of questions: a reply that answers none
      // has gone wrong. A later round may rightly find nothing to add.
      emptyHanded = round === 0 ? !gained : emptyHanded && !gained;
      cutOff = reply.cutOff;
      incomplete = cutOff || emptyHanded;
    }
    // Questions that came into the plan too late to be asked are still open.
    if (paperQuestions(plan).some((q) => !asked.has(q.id))) incomplete = true;

    if (answerCount(imported) === 0) {
      throw new PaperReadError(
        cutOff
          ? "The AI's reply was cut off before it gave any answers. Try again."
          : "Nothing in that document could be turned into answers. If it is a scan, check that the pages are legible, then try again.",
      );
    }

    // From here on the answers are in hand, and nothing may lose them: if the
    // calculator's numbers do not arrive — too slow, a failure, time up — the
    // reading ends without them.
    if (request && calcFitsPlan(plan, request.state)) {
      calc = calcFrom(plan, request, await within(calcReply, calcGraceMs, signal));
    } else {
      // The answers changed which calculation fits, or settled what the framing
      // had left open so that one fits only now. The numbers asked for so far
      // are for the wrong calculation; they are asked for once more, for the
      // plan as it has ended up. (A study with no calculation is not asked about.)
      side.abort();
      const again = signal.aborted ? null : calcRequest(plan);
      if (again) {
        calc = calcFrom(
          plan,
          again,
          await ask(calcPrompt(plan, again, settled), CALC_TOKENS, signal, "calculator").catch(() => null),
        );
      }
    }
  } finally {
    side.abort();
    signal.removeEventListener("abort", stopSide);
  }

  return {
    title: parseTag(first.text, "title").replace(/\s+/g, " ").slice(0, 200),
    source: parseTag(first.text, "source").replace(/\s+/g, " ").slice(0, 400),
    answers: imported,
    ...countImported(imported),
    calc,
    incomplete,
  };
}
