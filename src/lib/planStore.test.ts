// What the browser may and may not change in a stored plan, and how jobs that
// never finished are reported.

import assert from "node:assert/strict";
import { test } from "node:test";

import { JOB_TIMEOUT_MS, applyClientSave, settleStaleJobs, withoutServerFields } from "./planStore";
import { type PlanData, SERVER_OWNED_KEYS, emptyPlan } from "./steps";

test("a save from the browser never changes the AI's output or job state", () => {
  const stored: PlanData = {
    ...emptyPlan(),
    answers: { question: { population: "old" } },
    summary: "Finished review",
    finalizedAt: "2026-01-01T00:00:00.000Z",
    finalizeStatus: "done",
    protocolStatus: "processing",
    protocolStartedAt: "2026-01-01T00:05:00.000Z",
  };
  // The browser still believes the review is running and knows nothing of the protocol job.
  const fromBrowser = {
    title: "My plan",
    answers: { question: { population: "new" } },
    finalizeStatus: "processing",
    summary: "stale text",
    protocol: "something typed into the request",
    calc: { method: "twoMeans" },
  };
  const next = applyClientSave(stored, fromBrowser);
  assert.equal(next.answers.question.population, "new");
  assert.equal(next.title, "My plan");
  assert.deepEqual(next.calc, { method: "twoMeans" });
  assert.equal(next.summary, "Finished review");
  assert.equal(next.finalizeStatus, "done");
  assert.equal(next.protocolStatus, "processing");
  assert.equal(next.protocolStartedAt, "2026-01-01T00:05:00.000Z");
  assert.equal(next.protocol, undefined);
  assert.ok(!("protocol" in next));
});

test("a new plan cannot arrive with AI output attached", () => {
  const cleaned = withoutServerFields({ title: "x", answers: {}, summary: "forged", protocolStatus: "done" });
  for (const key of SERVER_OWNED_KEYS) assert.ok(!(key in cleaned), key);
  assert.equal(cleaned.title, "x");
  assert.deepEqual(withoutServerFields(null).answers, {});
});

test("jobs that never reported back are shown as failed, running ones are left alone", () => {
  const now = Date.parse("2026-06-01T12:00:00.000Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const updatedAt = new Date(now - 60_000);

  const running: PlanData = { ...emptyPlan(), finalizeStatus: "processing", finalizeStartedAt: ago(60_000) };
  assert.equal(settleStaleJobs(running, updatedAt, now), running);

  const dead: PlanData = { ...emptyPlan(), finalizeStatus: "processing", finalizeStartedAt: ago(JOB_TIMEOUT_MS + 1000) };
  const settled = settleStaleJobs(dead, updatedAt, now);
  assert.equal(settled.finalizeStatus, "error");
  assert.match(settled.finalizeError!, /did not finish/);

  const deadProtocol: PlanData = {
    ...emptyPlan(),
    summary: "review",
    finalizeStatus: "done",
    protocolStatus: "processing",
    protocolStartedAt: ago(JOB_TIMEOUT_MS * 2),
  };
  const p = settleStaleJobs(deadProtocol, updatedAt, now);
  assert.equal(p.protocolStatus, "error");
  assert.equal(p.finalizeStatus, "done");
  assert.equal(p.summary, "review");

  // Plans stuck before start times were recorded fall back on when they were last saved.
  const legacy: PlanData = { ...emptyPlan(), finalizeStatus: "processing" };
  assert.equal(settleStaleJobs(legacy, new Date(now - JOB_TIMEOUT_MS - 1), now).finalizeStatus, "error");
  assert.equal(settleStaleJobs(legacy, new Date(now - 1000), now).finalizeStatus, "processing");
  // Finished and idle plans are returned untouched.
  const done: PlanData = { ...emptyPlan(), finalizeStatus: "done", protocolStatus: "idle" };
  assert.equal(settleStaleJobs(done, updatedAt, now), done);
});
