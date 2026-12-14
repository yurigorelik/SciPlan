"use client";

import type { PaperCalcItem } from "@/lib/steps";

/**
 * Shown above the sample-size calculator when it was set up from a paper: the
 * numbers that came from the paper, each with where the paper gives it. A
 * number the student has since changed is theirs and drops off the list.
 */
export default function PaperCalcNote({
  items,
  source,
  paperTarget,
  readOnly,
  onDismiss,
}: {
  /** The numbers from the paper that are still in the calculator. */
  items: PaperCalcItem[];
  /** The paper, as a short citation. */
  source?: string;
  /** The plan's final target sample size is still the one the paper gives. */
  paperTarget?: boolean;
  readOnly: boolean;
  onDismiss: () => void;
}) {
  if (!items.length) return null;
  return (
    <section
      aria-label="Numbers taken from the paper"
      className="relative border-b border-citron-400 bg-citron-50 px-6 py-4"
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-citron-400" />
      <p className="eyebrow mb-1 text-citron-900">From the paper — check these numbers</p>
      <p className="max-w-3xl text-sm leading-relaxed text-slate-700">
        The calculator below starts from {items.length === 1 ? "a number" : `${items.length} numbers`}{" "}
        found in {source ? <span className="break-words">{source}</span> : "the paper"}. They are the
        paper&rsquo;s, not yours: replace any that will differ in your study. The sample size itself is
        worked out by the calculator.
      </p>
      <ul className="mt-3 max-w-3xl space-y-1.5 text-sm">
        {items.map((item) => (
          <li key={`${item.scope}:${item.key}`} className="break-words leading-relaxed">
            <span className="font-medium text-slate-900">
              {item.label}: <span className="font-mono text-[13px]">{item.shown || item.value}</span>
            </span>
            {item.from && <span className="text-slate-600"> — {item.from}</span>}
          </li>
        ))}
      </ul>
      {paperTarget && (
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-700">
          The final target sample size further down is the paper&rsquo;s too. It can differ from what the
          calculator gives for the same numbers, because papers use other formulas and allow for dropout in
          other ways. Once the numbers are yours, replace it with the calculator&rsquo;s result.
        </p>
      )}
      {!readOnly && (
        <button onClick={onDismiss} className="btn btn-quiet btn-xs -ml-2 mt-2">
          These are right for my study
        </button>
      )}
    </section>
  );
}
