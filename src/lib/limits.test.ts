// The limits themselves: how many wrong passwords, how many AI requests, where
// a request is taken to come from, and what someone over a limit is told.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import {
  aiDrafts,
  aiProtocols,
  aiReviews,
  clientAddress,
  signInFailuresByAddress,
  signInFailuresOverall,
  tooManyRequests,
  waitPhrase,
} from "./limits";
import { clearAllRateLimits } from "./rateLimit";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = 1_800_000_000_000;

beforeEach(() => clearAllRateLimits());

test("five wrong passwords lock one address for fifteen minutes, and only that address", () => {
  for (let i = 0; i < 5; i++) {
    assert.equal(signInFailuresByAddress.check("203.0.113.7", T0 + i).ok, true);
    signInFailuresByAddress.hit("203.0.113.7", T0 + i);
  }
  const locked = signInFailuresByAddress.check("203.0.113.7", T0 + MINUTE);
  assert.equal(locked.ok, false);
  assert.equal(locked.retryAfterSeconds, 14 * 60);
  assert.equal(signInFailuresByAddress.check("203.0.113.8", T0 + MINUTE).ok, true);
  assert.equal(signInFailuresByAddress.check("203.0.113.7", T0 + 15 * MINUTE).ok, true);
});

test("a correct sign-in clears the count for that address", () => {
  for (let i = 0; i < 4; i++) signInFailuresByAddress.hit("203.0.113.7", T0 + i);
  signInFailuresByAddress.reset("203.0.113.7");
  for (let i = 0; i < 4; i++) signInFailuresByAddress.hit("203.0.113.7", T0 + 10 + i);
  assert.equal(signInFailuresByAddress.check("203.0.113.7", T0 + 20).ok, true);
});

test("thirty wrong passwords from anywhere stop all guessing for a while", () => {
  // Each from a different address, as if the address header were being forged.
  for (let i = 0; i < 30; i++) {
    assert.equal(signInFailuresOverall.check("all", T0 + i).ok, true);
    signInFailuresOverall.hit("all", T0 + i);
  }
  assert.equal(signInFailuresOverall.check("all", T0 + MINUTE).ok, false);
  assert.equal(signInFailuresOverall.check("all", T0 + 15 * MINUTE).ok, true);
});

test("AI requests are limited per user, over a short window and over a day", () => {
  for (let i = 0; i < 40; i++) assert.equal(aiDrafts.take("u1", T0 + i).ok, true, `draft ${i + 1}`);
  assert.equal(aiDrafts.take("u1", T0 + MINUTE).ok, false);
  assert.equal(aiDrafts.take("u2", T0 + MINUTE).ok, true);
  assert.equal(aiDrafts.take("u1", T0 + 10 * MINUTE).ok, true);

  for (const limiter of [aiReviews, aiProtocols]) {
    for (let i = 0; i < 20; i++) assert.equal(limiter.take("u1", T0 + i).ok, true);
    const refused = limiter.take("u1", T0 + 30 * MINUTE);
    assert.deepEqual(refused, { ok: false, retryAfterSeconds: 30 * 60 });
    // Twenty more in each of the next two hours reaches the daily sixty…
    for (let i = 0; i < 20; i++) assert.equal(limiter.take("u1", T0 + HOUR + i).ok, true);
    for (let i = 0; i < 20; i++) assert.equal(limiter.take("u1", T0 + 2 * HOUR + i).ok, true);
    // …after which the hourly allowance coming back is not enough.
    const daily = limiter.take("u1", T0 + 4 * HOUR);
    assert.equal(daily.ok, false);
    assert.equal(daily.retryAfterSeconds, 20 * 60 * 60);
    assert.equal(limiter.take("u1", T0 + 24 * HOUR).ok, true);
  }
});

test("drafts have a daily ceiling as well", () => {
  // Forty every ten minutes, ten times over, is the day's four hundred.
  for (let round = 0; round < 10; round++) {
    for (let i = 0; i < 40; i++) {
      assert.equal(aiDrafts.take("u1", T0 + round * 10 * MINUTE + i).ok, true, `round ${round}, draft ${i + 1}`);
    }
  }
  const refused = aiDrafts.take("u1", T0 + 100 * MINUTE);
  assert.equal(refused.ok, false);
  assert.ok(refused.retryAfterSeconds > 22 * 60 * 60, String(refused.retryAfterSeconds));
});

test("the client address comes from the proxy, not from what the client claims", () => {
  const headers = (h: Record<string, string>) => new Headers(h);
  assert.equal(clientAddress(headers({ "x-real-ip": " 203.0.113.7 " })), "203.0.113.7");
  // X-Real-IP wins over a forwarded list.
  assert.equal(
    clientAddress(headers({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1" })),
    "203.0.113.7",
  );
  // In a forwarded list the last entry is the one the nearest proxy added.
  assert.equal(
    clientAddress(headers({ "x-forwarded-for": "10.0.0.1, 198.51.100.1 , 203.0.113.9" })),
    "203.0.113.9",
  );
  assert.equal(clientAddress(headers({ "x-forwarded-for": "203.0.113.9" })), "203.0.113.9");
  assert.equal(clientAddress(headers({ "x-forwarded-for": " , " })), "unknown");
  assert.equal(clientAddress(headers({})), "unknown");
  // Something absurdly long cannot be used to fill memory.
  assert.equal(clientAddress(headers({ "x-real-ip": "9".repeat(5000) })).length, 64);
});

test("waits are described in round, readable terms", () => {
  assert.equal(waitPhrase(0), "in about a minute");
  assert.equal(waitPhrase(1), "in about a minute");
  assert.equal(waitPhrase(60), "in about a minute");
  assert.equal(waitPhrase(61), "in about 2 minutes");
  assert.equal(waitPhrase(14 * 60), "in about 14 minutes");
  assert.equal(waitPhrase(59 * 60), "in about 59 minutes");
  assert.equal(waitPhrase(60 * 60), "in about an hour");
  assert.equal(waitPhrase(80 * 60), "in about an hour");
  assert.equal(waitPhrase(100 * 60), "in about 2 hours");
  assert.equal(waitPhrase(20 * 60 * 60), "in about 20 hours");
});

test("a request over its limit gets a 429 that says when to come back", async () => {
  const response = tooManyRequests("AI reviews", { ok: false, retryAfterSeconds: 1500 });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "1500");
  assert.deepEqual(await response.json(), {
    error: "You have reached the limit for AI reviews for now. Try again in about 25 minutes.",
  });
});
