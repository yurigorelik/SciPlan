// How often things may be done: failed sign-ins, and the requests that cost
// money because they call the AI. The AI numbers are meant to be out of reach
// for someone working on their plans, or showing the tool to a class, and to
// cap what any one account can spend in a day. They apply to administrators
// too.
//
// The counting is in memory (see `rateLimit.ts`), so these limits hold per
// server instance and start again when the server restarts.

import { createRateLimiter, type RateDecision } from "./rateLimit";
import { createReadingGate } from "./readingGate";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// ── Built-in administrator sign-in ───────────────────────────────────────────
// Only wrong guesses are counted, and a correct sign-in clears the count for
// that address, so an administrator who mistypes once is never held up.

/** Wrong passwords from one client address. */
export const signInFailuresByAddress = createRateLimiter("signin:address", [
  { limit: 5, windowMs: 15 * MINUTE },
]);

/**
 * Wrong passwords from everywhere together. The client address comes from a
 * header, which can be forged when the app is reached without a trusted proxy
 * in front of it, so this cap is what actually bounds guessing. The price is
 * that someone hammering the form can keep the built-in administrator locked
 * out while they do; Google and Microsoft sign-in are unaffected.
 */
export const signInFailuresOverall = createRateLimiter("signin:overall", [
  { limit: 30, windowMs: 15 * MINUTE },
]);

// ── AI requests, per signed-in user ──────────────────────────────────────────

/** "Draft with AI" for a question or a section. */
export const aiDrafts = createRateLimiter("ai:draft", [
  { limit: 40, windowMs: 10 * MINUTE },
  { limit: 400, windowMs: DAY },
]);

/** The AI review of a plan. */
export const aiReviews = createRateLimiter("ai:review", [
  { limit: 20, windowMs: HOUR },
  { limit: 60, windowMs: DAY },
]);

/** The generated protocol. */
export const aiProtocols = createRateLimiter("ai:protocol", [
  { limit: 20, windowMs: HOUR },
  { limit: 60, windowMs: DAY },
]);

/** Reading an uploaded paper to start a plan from it. Each one puts a whole document to the AI three times or more. */
export const aiImports = createRateLimiter("ai:import", [
  { limit: 6, windowMs: 10 * MINUTE },
  { limit: 30, windowMs: DAY },
]);

/**
 * The papers being read at the same moment. A reading holds its PDF in memory
 * several times over, so the documents under way are kept to what a small
 * server can carry — two of the largest uploads, or dozens of ordinary
 * articles — and one person to two readings at a time.
 */
export const paperReadings = createReadingGate("ai:import", 48 * 1024 * 1024, 2);

/**
 * The address a request came from, as reported by the proxy in front of the
 * app. Railway's edge sets `X-Real-IP`. Failing that, the last entry of
 * `X-Forwarded-For` is the one added by the nearest proxy (the earlier entries
 * are whatever the client chose to send).
 */
export function clientAddress(headers: Headers): string {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real.slice(0, 64);
  const forwarded = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const nearest = forwarded[forwarded.length - 1];
  return nearest ? nearest.slice(0, 64) : "unknown";
}

/** "in about 4 minutes", "in about 2 hours": how long to wait, for a message. */
export function waitPhrase(seconds: number): string {
  const minutes = Math.ceil(Math.max(0, seconds) / 60);
  if (minutes <= 1) return "in about a minute";
  if (minutes < 60) return `in about ${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours <= 1 ? "in about an hour" : `in about ${hours} hours`;
}

/**
 * The response for a request that is over its limit: HTTP 429 with a
 * `Retry-After` header and a message the wizard shows as it is. `what` names
 * the thing in the plural, for example "AI drafts".
 */
export function tooManyRequests(what: string, decision: RateDecision): Response {
  return Response.json(
    {
      error: `You have reached the limit for ${what} for now. Try again ${waitPhrase(decision.retryAfterSeconds)}.`,
    },
    {
      status: 429,
      headers: { "Retry-After": String(Math.max(1, decision.retryAfterSeconds)) },
    },
  );
}
