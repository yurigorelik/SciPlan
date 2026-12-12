"use client";

// The last stop — the route looked back on. Every section with its emblem and
// the decision it records in one line, as the AI will read it, and the three
// things left to do before the journey ends with a protocol in hand.

import type { ReactNode } from "react";
import { stageHeadline, type PlanReader } from "@/lib/journey";
import { STEPS, isStepSkipped, stepProgress, type FinalizeStatus } from "@/lib/steps";
import Emblem from "../Emblem";
import { stageOf } from "../stages";

/** Each section as a stop on the route: what it says, and how complete it is. */
export function Itinerary({ plan, onJump }: { plan: PlanReader; onJump: (index: number) => void }) {
  return (
    <ol>
      {STEPS.map((s, i) => {
        const stage = stageOf(s.id);
        const skipped = isStepSkipped(plan.data, s.id);
        const p = stepProgress(plan.data, s);
        const complete = !skipped && p.total > 0 && p.filled === p.total;
        const removed = (plan.data.removed?.[s.id] ?? []).length;
        const headline = skipped ? "" : stageHeadline(plan, s.id);
        return (
          <li key={s.id} className={`${stage.theme} relative`}>
            {i < STEPS.length - 1 && (
              <span aria-hidden className="absolute bottom-0 left-[31px] top-10 border-l-2 border-dotted border-slate-300" />
            )}
            <button
              type="button"
              onClick={() => onJump(i)}
              className="flex w-full items-start gap-3 px-4 py-2.5 text-left transition hover:bg-citron-50 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700"
            >
              <span
                aria-hidden
                className={`relative z-10 grid h-8 w-8 shrink-0 place-items-center rounded-full ${
                  skipped ? "border border-dashed border-slate-400 bg-white text-slate-400" : "bg-step-ink text-white"
                }`}
              >
                <Emblem id={stage.id} className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-3">
                  <span
                    className={`truncate text-sm font-medium ${
                      skipped ? "text-slate-400 line-through" : "text-slate-900"
                    }`}
                  >
                    {s.title}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tracking-label">
                    {skipped ? (
                      <span className="text-slate-500">skipped</span>
                    ) : complete ? (
                      <span className="text-emerald-700">complete</span>
                    ) : (
                      <span className="text-slate-600">
                        {p.filled}/{p.total}
                      </span>
                    )}
                  </span>
                </span>
                <span className="mt-0.5 line-clamp-2 block text-xs leading-snug text-slate-600 [overflow-wrap:anywhere]">
                  {skipped
                    ? "Left out on purpose — the review is told so."
                    : headline || "Nothing recorded here yet."}
                  {removed > 0 && !skipped && ` (${removed} removed)`}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

type Gate = "done" | "now" | "ahead" | "stale" | "failed";

/** The last leg: the plan, the AI review, the protocol — and which of them is done. */
export function Arrival({
  answered,
  questions,
  hasReview,
  reviewStatus,
  reviewStale,
  hasProtocol,
  protocolStatus,
  protocolStale,
}: {
  answered: number;
  questions: number;
  hasReview: boolean;
  reviewStatus: FinalizeStatus;
  reviewStale: boolean;
  hasProtocol: boolean;
  protocolStatus: FinalizeStatus;
  protocolStale: boolean;
}) {
  const review: { gate: Gate; note: string } =
    reviewStatus === "processing"
      ? { gate: "now", note: "Being written now" }
      : reviewStatus === "error" && !hasReview
        ? { gate: "failed", note: "Did not finish — run it again" }
        : hasReview
          ? reviewStale
            ? { gate: "stale", note: "Written before your latest changes" }
            : { gate: "done", note: "Written" }
          : { gate: "now", note: "Ready when you are" };
  const protocol: { gate: Gate; note: string } =
    protocolStatus === "processing"
      ? { gate: "now", note: "Being written now" }
      : protocolStatus === "error" && !hasProtocol
        ? { gate: "failed", note: "Did not finish — generate it again" }
        : hasProtocol
          ? protocolStale
            ? { gate: "stale", note: "Written before the latest review" }
            : { gate: "done", note: "Written" }
          : hasReview
            ? { gate: "now", note: "Ready to generate" }
            : { gate: "ahead", note: "After the review" };

  return (
    <ol className="grid border border-slate-300 bg-white shadow-sm sm:grid-cols-3">
      <GateCell number="1" title="Your plan" gate={answered > 0 ? "done" : "now"}>
        {answered}/{questions} questions answered
      </GateCell>
      <GateCell number="2" title="AI review" gate={review.gate} divided>
        {review.note}
      </GateCell>
      <GateCell number="3" title="Study protocol" gate={protocol.gate} divided>
        {protocol.note}
      </GateCell>
    </ol>
  );
}

function GateCell({
  number,
  title,
  gate,
  divided = false,
  children,
}: {
  number: string;
  title: string;
  gate: Gate;
  divided?: boolean;
  children: ReactNode;
}) {
  const done = gate === "done";
  return (
    <li
      className={`flex items-center gap-3 px-4 py-3 ${
        divided ? "border-t border-slate-200 sm:border-l sm:border-t-0" : ""
      }`}
    >
      <span
        aria-hidden
        className={`grid h-8 w-8 shrink-0 place-items-center rounded-full font-mono text-xs font-semibold ${
          done
            ? "bg-brand-700 text-citron-300"
            : gate === "ahead"
              ? "border border-dashed border-slate-400 text-slate-500"
              : "border-2 border-brand-700 bg-citron-200 text-brand-800"
        }`}
      >
        {done ? (
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5">
            <path d="M3.5 8.5l3 3 6-6.5" />
          </svg>
        ) : (
          number
        )}
      </span>
      <span className="min-w-0">
        <span className="block font-mono text-[10px] uppercase tracking-label text-slate-500">{title}</span>
        <span
          className={`block text-sm leading-snug ${
            gate === "stale" ? "text-amber-900" : gate === "failed" ? "text-red-700" : "text-slate-800"
          }`}
        >
          {children}
        </span>
      </span>
    </li>
  );
}
