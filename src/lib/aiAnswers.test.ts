import { test } from "node:test";
import assert from "node:assert/strict";
import { clip, coerce, describeField, parseAnswerBlocks, parseAnswers, textOf, unwrap } from "./aiAnswers";
import type { FieldDef } from "./steps";

const select: FieldDef = {
  key: "blinding",
  label: "Blinding",
  type: "select",
  options: ["Open-label (no blinding)", "Single-blind", "Double-blind", "Not applicable"],
};
const multi: FieldDef = {
  key: "confounders",
  label: "Confounders",
  type: "multiselect",
  options: ["Age", "Sex / gender", "Lifestyle (diet, exercise, smoking)", "Site / cluster"],
};
const text: FieldDef = { key: "population", label: "Population", type: "text", placeholder: "e.g. adults" };
const paragraph: FieldDef = { key: "notes", label: "Notes", type: "textarea", placeholder: "Say what you plan." };

test("only the text of a reply is read, not its thinking", () => {
  assert.equal(
    textOf([
      { type: "thinking" },
      { type: "text", text: " one " },
      { type: "text", text: "two " },
    ]),
    "one two",
  );
});

test("a question is described with its key, its options and what was asked for", () => {
  const plain = describeField(select);
  assert.match(plain, /^key: blinding\nquestion: Blinding\nanswer with exactly one of these options/);
  assert.match(plain, / {2}- Double-blind/);
  assert.doesNotMatch(plain, /note:|what the options mean/);

  const full = describeField(select, {
    key: "design.blinding",
    note: "as the document reports it",
    glossary: { "Double-blind": "neither side knows", "No such option": "ignored" },
  });
  assert.match(full, /^key: design\.blinding\n/);
  assert.match(full, /\nnote: as the document reports it\n/);
  assert.match(full, /what the options mean[^\n]*\n {2}- Double-blind: neither side knows$/);
  assert.doesNotMatch(full, /No such option/);
});

test("the example under a free-text question can be replaced or left out", () => {
  assert.match(describeField(text), /answer in free text \(one short phrase or sentence\)\nexample of the shape wanted: e\.g\. adults$/);
  assert.match(describeField(paragraph), /at most three sentences/);
  assert.doesNotMatch(describeField(paragraph, { example: null }), /example of the shape wanted/);
  assert.match(describeField(text, { freeText: "one line", example: "e.g. children" }), /\none line\nexample of the shape wanted: e\.g\. children$/);
});

test("answers are read with their attributes, in any order and either kind of quote", () => {
  const blocks = parseAnswerBlocks(
    [
      '<answer key="a" basis="paper">One &amp; two</answer>',
      "<answer basis='suggested' key='b'>Three</answer>",
      '<answer key="c" from="Table 2: HbA1c > 7% at baseline" BASIS="paper">  8.1  </answer>',
      '<answer basis="paper">no key</answer>',
      "<answer key=\"d\">\nline one\nline two\n</answer>",
    ].join("\n"),
  );
  assert.deepEqual(
    blocks.map((b) => b.key),
    ["a", "b", "c", "d"],
  );
  assert.equal(blocks[0].text, "One & two");
  assert.equal(blocks[1].attrs.basis, "suggested");
  // A ">" inside a quoted attribute does not end the tag.
  assert.equal(blocks[2].attrs.from, "Table 2: HbA1c > 7% at baseline");
  assert.equal(blocks[2].attrs.basis, "paper");
  assert.equal(blocks[2].text, "8.1");
  assert.equal(blocks[3].text, "line one\nline two");
});

test("a block that was never closed ends at the next one, and a block cut off at the end is left out", () => {
  const blocks = parseAnswerBlocks(
    [
      '<answer key="a" basis="paper">First',
      '<answer key="b" basis="paper">Second</answer>',
      '<answer key="c" basis="paper">Cut off in mid',
    ].join("\n"),
  );
  assert.deepEqual(
    blocks.map((b) => [b.key, b.text]),
    [
      ["a", "First"],
      ["b", "Second"],
    ],
  );
});

test("a reply of nothing but opening tags is read in good time", () => {
  const started = Date.now();
  const blocks = parseAnswerBlocks('<answer key="x" basis="paper">\n'.repeat(20_000));
  assert.equal(blocks.length, 19_999);
  assert.ok(Date.now() - started < 2000, "took too long");
});

test("long runs of space, quotation marks or stray tags in a reply are read in good time", () => {
  // Each of these took time that grows with the square of the run to a pattern that backtracks.
  const runs = [" ", '"', "'", "`", "\n", "."];
  const started = Date.now();
  for (const c of runs) {
    const run = c.repeat(200_000);
    assert.equal(unwrap(`${run}Double-blind${run}`), c === "." ? `${run}Double-blind${run}` : "Double-blind");
    // Wrapping is taken off; anything else that long before the option is more than an answer can hold.
    assert.equal(coerce(select, `${run}Double-blind${run}`), c === "." ? null : "Double-blind", JSON.stringify(c));
    assert.equal(coerce(multi, `Age${run}Sex / gender${run}`) !== undefined, true);
    const blocks = parseAnswerBlocks(`<answer key="a" basis="paper">${run}x${run}</answer><answer key="b">${run}`);
    assert.deepEqual(blocks.map((b) => b.key), ["a"]);
  }
  // Tags that never end, and quotation marks that never close.
  parseAnswerBlocks('<answer key="'.repeat(30_000));
  parseAnswerBlocks("<answer ".repeat(30_000) + "</answer>".repeat(30_000));
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
});

test("a block's text is kept to a sensible length, however long the reply makes it", () => {
  const [block] = parseAnswerBlocks(`<answer key="a">${"word ".repeat(10_000)}</answer>`);
  assert.ok(block.text.length <= 20_000);
  // An answer naming options is matched however much else it says.
  assert.equal(coerce(select, `Double-blind ${"and more ".repeat(5_000)}`), "Double-blind");
});

test("the older reader still takes answers that carry extra attributes", () => {
  assert.deepEqual(parseAnswers('<answer key="x" basis="paper"> yes </answer><answer key="y">no</answer>'), {
    x: "yes",
    y: "no",
  });
});

test("a long text is cut at a natural break, and shows that it was cut", () => {
  assert.equal(clip("short", 10), "short");

  const sentences = "First sentence here. Second sentence follows it. Third one is cut off somewhere in the middle.";
  const cut = clip(sentences, 60);
  assert.equal(cut, "First sentence here. Second sentence follows it.…");
  assert.ok(cut.length <= 60);

  const lines = clip("alpha beta\ngamma delta\nepsilon zeta eta theta", 30);
  assert.equal(lines, "alpha beta\ngamma delta…");

  // With no break near the end, the cut falls between words.
  const words = clip("one two three four five six seven eight nine ten eleven twelve", 40);
  assert.match(words, /^one two three four five six seven( eight)?…$/);
  assert.ok(words.length <= 40);

  // And with no spaces at all, anywhere.
  const solid = clip("x".repeat(100), 20);
  assert.equal(solid.length, 20);
  assert.ok(solid.endsWith("…"));
});

test("a drafted answer is forced into a value the question can hold", () => {
  assert.equal(coerce(select, "double-blind."), "Double-blind");
  assert.equal(coerce(select, '"Single-blind"'), "Single-blind");
  assert.equal(coerce(select, "Triple-blind"), null);
  assert.equal(coerce(select, "   "), null);

  assert.deepEqual(coerce(multi, "Age | Sex / gender | Nonsense"), ["Age", "Sex / gender"]);
  // An option with commas of its own survives a comma-separated answer.
  assert.deepEqual(coerce(multi, "Lifestyle (diet, exercise, smoking)"), ["Lifestyle (diet, exercise, smoking)"]);
  assert.deepEqual(coerce(multi, "Age\nSite / cluster"), ["Age", "Site / cluster"]);
  assert.equal(coerce(multi, "none of these"), null);

  assert.equal(coerce(text, "  Adults aged 65 or over  "), "Adults aged 65 or over");
  assert.equal(String(coerce(text, "word ".repeat(200))).length <= 400, true);
  assert.equal(String(coerce(paragraph, "word ".repeat(200), 50)).length <= 50, true);
});
