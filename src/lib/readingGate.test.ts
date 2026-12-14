import { test } from "node:test";
import assert from "node:assert/strict";
import { createReadingGate } from "./readingGate";

const MB = 1024 * 1024;
let n = 0;
/** A gate of its own for each test: the counts are kept by name. */
const gate = (maxBytes: number, maxPerUser: number) => createReadingGate(`test-${n++}`, maxBytes, maxPerUser);

function mustEnter(g: ReturnType<typeof gate>, userId: string, bytes: number) {
  const entered = g.enter(userId, bytes);
  assert.ok("leave" in entered, `a reading of ${bytes} bytes for ${userId} should be let in`);
  return entered.leave;
}

test("readings are let in while the documents under way fit the budget", () => {
  const g = gate(48 * MB, 5);
  const first = mustEnter(g, "ana", 20 * MB);
  const second = mustEnter(g, "ben", 20 * MB);
  // A third large one has to wait; a small one still fits.
  assert.deepEqual(g.enter("cho", 20 * MB), { refused: "busy" });
  assert.equal(g.refusal("cho", 20 * MB), "busy");
  const small = mustEnter(g, "cho", 2 * MB);
  // Room comes back when a reading ends.
  first();
  const third = mustEnter(g, "dee", 20 * MB);
  for (const leave of [second, small, third]) leave();
  assert.equal(g.refusal("eve", 48 * MB), null);
});

test("one person cannot have more than their share under way", () => {
  const g = gate(48 * MB, 2);
  const a = mustEnter(g, "ana", MB);
  const b = mustEnter(g, "ana", MB);
  assert.deepEqual(g.enter("ana", MB), { refused: "yours" });
  // Someone else is not held up by it.
  const other = mustEnter(g, "ben", MB);
  a();
  const c = mustEnter(g, "ana", MB);
  for (const leave of [b, c, other]) leave();
});

test("leaving twice gives the room back once, and asking takes none", () => {
  const g = gate(10 * MB, 1);
  const leave = mustEnter(g, "ana", 8 * MB);
  const other = mustEnter(g, "ben", 2 * MB);
  leave();
  leave();
  // Had the second call counted, ten megabytes would now seem free with two still in use.
  assert.equal(g.refusal("cho", 9 * MB), "busy");
  assert.equal(g.refusal("cho", 8 * MB), null);
  assert.equal(g.refusal("cho", 8 * MB), null);
  mustEnter(g, "ana", MB)();
  other();
});

test("a document is read when nothing else is, however large it is", () => {
  const g = gate(10 * MB, 1);
  const leave = mustEnter(g, "ana", 20 * MB);
  assert.deepEqual(g.enter("ben", 1), { refused: "busy" });
  leave();
  mustEnter(g, "ben", 1)();
});

test("gates of the same name share their count, as copies of one module must", () => {
  const name = `shared-${n++}`;
  const one = createReadingGate(name, 10 * MB, 1);
  const two = createReadingGate(name, 10 * MB, 1);
  const entered = one.enter("ana", 8 * MB);
  assert.ok("leave" in entered);
  assert.equal(two.refusal("ana", MB), "yours");
  assert.equal(two.refusal("ben", 8 * MB), "busy");
  entered.leave();
  assert.equal(two.refusal("ana", MB), null);
});
