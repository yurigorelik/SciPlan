// The in-memory rate limiter: what it allows, what it refuses, how long it
// says to wait, and that it cannot grow without bound.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { clearAllRateLimits, createRateLimiter, rateLimitKeyCount } from "./rateLimit";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const T0 = 1_800_000_000_000;

beforeEach(() => clearAllRateLimits());

test("events are allowed up to the limit, then refused with the time to wait", () => {
  const limiter = createRateLimiter("t1", [{ limit: 3, windowMs: MINUTE }]);
  assert.deepEqual(limiter.take("a", T0), { ok: true, retryAfterSeconds: 0 });
  assert.equal(limiter.take("a", T0 + 10 * SECOND).ok, true);
  assert.equal(limiter.take("a", T0 + 20 * SECOND).ok, true);

  // The fourth has to wait until the first is a minute old.
  const refused = limiter.take("a", T0 + 30 * SECOND);
  assert.deepEqual(refused, { ok: false, retryAfterSeconds: 30 });
  // A refused event is not recorded, so asking again does not push the wait out.
  assert.deepEqual(limiter.take("a", T0 + 45 * SECOND), { ok: false, retryAfterSeconds: 15 });
});

test("an event stops counting once it is as old as the window", () => {
  const limiter = createRateLimiter("t2", [{ limit: 2, windowMs: MINUTE }]);
  limiter.hit("a", T0);
  limiter.hit("a", T0 + 1);
  assert.equal(limiter.check("a", T0 + MINUTE - 1).ok, false);
  assert.equal(limiter.check("a", T0 + MINUTE).ok, true);
  // Only one of the two has left the window, so one more is allowed, not two.
  assert.equal(limiter.take("a", T0 + MINUTE).ok, true);
  assert.equal(limiter.take("a", T0 + MINUTE).ok, false);
});

test("every rule has to be satisfied, and the wait is the longest one", () => {
  const limiter = createRateLimiter("t3", [
    { limit: 2, windowMs: 10 * SECOND },
    { limit: 4, windowMs: 10 * MINUTE },
  ]);
  assert.equal(limiter.take("a", T0).ok, true);
  assert.equal(limiter.take("a", T0 + SECOND).ok, true);
  // Short rule: two in ten seconds.
  assert.deepEqual(limiter.take("a", T0 + 2 * SECOND), { ok: false, retryAfterSeconds: 8 });
  assert.equal(limiter.take("a", T0 + 20 * SECOND).ok, true);
  assert.equal(limiter.take("a", T0 + 21 * SECOND).ok, true);
  // Long rule: four in ten minutes, however they were spaced.
  const refused = limiter.take("a", T0 + 5 * MINUTE);
  assert.equal(refused.ok, false);
  assert.equal(refused.retryAfterSeconds, 5 * 60);
  assert.equal(limiter.take("a", T0 + 10 * MINUTE).ok, true);
});

test("check records nothing; hit records even when over the limit", () => {
  const limiter = createRateLimiter("t4", [{ limit: 1, windowMs: MINUTE }]);
  for (let i = 0; i < 5; i++) assert.equal(limiter.check("a", T0).ok, true);
  limiter.hit("a", T0);
  limiter.hit("a", T0 + 30 * SECOND);
  // The wait runs from the most recent event, because that one was recorded too.
  assert.deepEqual(limiter.check("a", T0 + 40 * SECOND), { ok: false, retryAfterSeconds: 50 });
});

test("refund gives back the most recent event, and reset forgets a key", () => {
  const limiter = createRateLimiter("t5", [{ limit: 2, windowMs: MINUTE }]);
  limiter.take("a", T0);
  limiter.take("a", T0 + SECOND);
  assert.equal(limiter.check("a", T0 + 2 * SECOND).ok, false);
  limiter.refund("a");
  assert.equal(limiter.check("a", T0 + 2 * SECOND).ok, true);
  limiter.refund("a");
  limiter.refund("a"); // nothing left to give back
  assert.equal(rateLimitKeyCount(), 0);

  limiter.take("a", T0);
  limiter.take("a", T0);
  limiter.reset("a");
  assert.equal(limiter.take("a", T0).ok, true);
});

test("keys and limiters keep separate counts", () => {
  const one = createRateLimiter("t6-one", [{ limit: 1, windowMs: MINUTE }]);
  const two = createRateLimiter("t6-two", [{ limit: 1, windowMs: MINUTE }]);
  assert.equal(one.take("a", T0).ok, true);
  assert.equal(one.take("a", T0).ok, false);
  assert.equal(one.take("b", T0).ok, true);
  assert.equal(two.take("a", T0).ok, true);
});

test("two limiters made with the same name share their counts", () => {
  // Next.js can load a module once per route bundle; the counts must not split.
  const first = createRateLimiter("t7", [{ limit: 1, windowMs: MINUTE }]);
  const second = createRateLimiter("t7", [{ limit: 1, windowMs: MINUTE }]);
  assert.equal(first.take("a", T0).ok, true);
  assert.equal(second.take("a", T0).ok, false);
});

test("a clock that steps backwards does not un-count events", () => {
  const limiter = createRateLimiter("t8", [{ limit: 2, windowMs: MINUTE }]);
  limiter.hit("a", T0 + 30 * SECOND);
  limiter.hit("a", T0); // clock went back
  assert.equal(limiter.check("a", T0 + 31 * SECOND).ok, false);
});

test("keys that have expired are forgotten", () => {
  const limiter = createRateLimiter("t9", [{ limit: 5, windowMs: MINUTE }]);
  for (let i = 0; i < 500; i++) limiter.hit(`visitor-${i}`, T0);
  assert.equal(rateLimitKeyCount(), 500);
  // Well after the window, one more event triggers the sweep.
  limiter.hit("late", T0 + 5 * MINUTE);
  assert.equal(rateLimitKeyCount(), 1);
});

test("the number of keys is capped, dropping the least recently used", () => {
  const limiter = createRateLimiter("t10", [{ limit: 1, windowMs: 60 * MINUTE }]);
  limiter.hit("first", T0);
  for (let i = 0; i < 20_500; i++) limiter.hit(`flood-${i}`, T0 + 1);
  assert.ok(rateLimitKeyCount() <= 20_000, `kept ${rateLimitKeyCount()} keys`);
  // The newest key is still counted; the oldest has been dropped.
  assert.equal(limiter.check("flood-20499", T0 + 2).ok, false);
  assert.equal(limiter.check("first", T0 + 2).ok, true);
});

test("only as many events as the largest limit are remembered per key", () => {
  const limiter = createRateLimiter("t11", [{ limit: 3, windowMs: MINUTE }]);
  for (let i = 0; i < 1000; i++) limiter.hit("a", T0 + i);
  // Still refused, and the wait is measured from the third most recent event.
  assert.deepEqual(limiter.check("a", T0 + 1000), { ok: false, retryAfterSeconds: 60 });
  assert.equal(limiter.check("a", T0 + 997 + MINUTE).ok, true);
});

test("a limiter needs at least one sensible rule", () => {
  assert.throws(() => createRateLimiter("bad", []));
  assert.throws(() => createRateLimiter("bad", [{ limit: 0, windowMs: MINUTE }]));
  assert.throws(() => createRateLimiter("bad", [{ limit: 1, windowMs: 0 }]));
});
