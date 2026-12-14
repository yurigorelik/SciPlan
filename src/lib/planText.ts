// The plan as readable text for the AI: every answer that is part of the plan,
// the sample-size calculation and feasibility check, and what the student
// deliberately left out.

import { sampleSizeLines } from "./planCalc";
import {
  type PlanContext,
  type PlanData,
  STEPS,
  isFieldRemoved,
  isStepSkipped,
  planContext,
  visibleFields,
} from "./steps";

/** How participants come to be in each group, as the design line puts it. */
function allocation(ctx: PlanContext): string {
  if (ctx.randomized) return "randomized";
  if (!ctx.design?.interventional) return "no intervention assigned by the investigators";
  // Only a pilot or feasibility study leaves this open, until its randomization is decided.
  if (ctx.randomized === null) return "intervention study; whether participants will be randomized is not decided yet";
  return "non-randomized intervention study";
}

/**
 * Render the whole plan as readable text for the AI.
 *
 * Skipped sections and removed questions are left out, but they are named at
 * the end so the AI treats them as deliberate choices rather than gaps to
 * complain about. Questions that do not apply to the chosen design are simply
 * absent.
 */
export function buildPlanText(data: PlanData): string {
  const lines: string[] = [`Working title: ${data.title}`];
  const omitted: string[] = [];
  const ctx = planContext(data);

  if (ctx.design) {
    lines.push(
      `Study design: ${ctx.design.label} (${allocation(ctx)}).`,
      `Reporting guideline for this design: ${ctx.design.guideline}.`,
    );
  }

  for (const step of STEPS) {
    if (isStepSkipped(data, step.id)) {
      omitted.push(`the whole "${step.title}" section`);
      continue;
    }
    const answers = data.answers[step.id] || {};
    const fields = visibleFields(data, step);
    const filled = fields
      .map((f) => {
        const raw = answers[f.key];
        const value = Array.isArray(raw) ? raw.join(", ") : (raw ?? "").trim();
        return value ? `  - ${f.label}: ${value}` : null;
      })
      .filter(Boolean) as string[];
    if (step.id === "sampleSize") {
      filled.push(...sampleSizeLines(data).map((l) => `  - ${l}`));
    }
    if (filled.length) {
      lines.push(`\n${step.title}:`);
      lines.push(...filled);
    }
    for (const key of data.removed?.[step.id] ?? []) {
      const f = step.fields.find((x) => x.key === key);
      // Only questions that apply to this design count as removed.
      if (f && isFieldRemoved(data, step.id, key) && (!f.showIf || f.showIf(ctx))) {
        omitted.push(`"${f.label}" (${step.title})`);
      }
    }
  }

  if (omitted.length) {
    lines.push(
      "\nThe student deliberately removed the following from their plan, so treat them as out of scope rather than as omissions to flag:",
    );
    for (const o of omitted) lines.push(`  - ${o}`);
  }

  return lines.join("\n");
}

/** A short, stable fingerprint of a text (FNV-1a, 32 bits). */
export function textFingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * A fingerprint of everything in the plan that the AI is shown, apart from the
 * title. It is stored with the review, so the page can tell when the plan has
 * moved on since the review was written.
 */
export function planFingerprint(data: PlanData): string {
  return textFingerprint(buildPlanText(data).split("\n").slice(1).join("\n"));
}

/** The fingerprint of what a protocol is written from: the plan and its review. */
export function protocolFingerprint(data: PlanData, summary: string): string {
  return textFingerprint(`${planFingerprint(data)}\n${summary}`);
}
