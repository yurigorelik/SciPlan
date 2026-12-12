// Running the long AI jobs — the review and the protocol — so that the result
// is either a complete document or a message the student can act on.

import Anthropic from "@anthropic-ai/sdk";
import { MODEL } from "./anthropic";

/** A failure with a message written for the person using the site. */
export class AiJobError extends Error {}

/** Give up on a single request after this long, before the job is declared stale. */
const REQUEST_TIMEOUT_MS = 15 * 60 * 1000;

interface DocumentRequest {
  system: string;
  prompt: string;
  maxTokens: number;
  /** What is being written, for messages: "the review", "the protocol". */
  what: string;
}

/**
 * Ask the model for one complete document.
 *
 * The response is streamed, because a long document can take minutes and a
 * plain request would time out. A document that was cut off, declined or empty
 * is an error — never a partial result presented as finished.
 */
export async function generateDocument(client: Anthropic, req: DocumentRequest): Promise<string> {
  const stream = client.messages.stream(
    {
      model: MODEL,
      max_tokens: req.maxTokens,
      thinking: { type: "adaptive" },
      system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: req.prompt }],
    },
    { timeout: REQUEST_TIMEOUT_MS },
  );
  const msg = await stream.finalMessage();

  if (msg.stop_reason === "refusal") {
    throw new AiJobError(
      `The AI declined to write ${req.what} for this plan. Check the plan for anything that could be read as unsafe or inappropriate, then try again.`,
    );
  }
  const text = msg.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("")
    .trim();
  if (msg.stop_reason === "max_tokens") {
    throw new AiJobError(
      `${capitalize(req.what)} was cut off before it was finished, so nothing was saved. Try again; if it keeps happening, shorten the literature pasted into the plan.`,
    );
  }
  if (!text) {
    throw new AiJobError(`The AI returned an empty document instead of ${req.what}. Try again.`);
  }
  return text;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Turn any failure of an AI request into a message the student can act on. */
export function describeAiError(err: unknown, what: string): string {
  if (err instanceof AiJobError) return err.message;
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return `The AI service took too long to respond, so ${what} was not completed. Try again.`;
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return "The AI service could not be reached. Try again in a moment.";
  }
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return "The AI service rejected this site's API key. The site administrator needs to check the ANTHROPIC_API_KEY setting.";
  }
  if (err instanceof Anthropic.NotFoundError) {
    return `The AI model configured for this site (${MODEL}) is not available. The site administrator needs to check the ANTHROPIC_MODEL setting.`;
  }
  if (err instanceof Anthropic.RateLimitError) {
    return "The AI service is receiving too many requests right now. Wait a minute and try again.";
  }
  if (err instanceof Anthropic.APIError) {
    const status = err.status ?? 0;
    if (status === 529 || status >= 500) {
      return "The AI service is temporarily overloaded or unavailable. Try again in a few minutes.";
    }
    if (status === 413 || /too long|too many tokens|context window/i.test(err.message)) {
      return "The plan is too long for the AI to read in one go, usually because of the literature pasted into it. Shorten the abstracts or full text and try again.";
    }
    return `The AI service could not process the request (error ${status || "unknown"}). Try again; if it keeps failing, tell the site administrator.`;
  }
  return `Something went wrong while writing ${what}. Try again.`;
}
