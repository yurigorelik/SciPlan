"use client";

// Stage 1 — the research question, taking shape. The building blocks are
// waypoints on a trail, joined by the words that make them one sentence:
// "In … does … compared with … change …". A block is solid once it is
// answered and leads to its question when selected.

import {
  QUESTION_KINDS,
  assembleQuestion,
  beforeBracket,
  questionFrame,
  type PlanReader,
} from "@/lib/journey";
import { Fragment, type ReactNode } from "react";
import { Blank, FieldLink, OpenTag, Part, Tag } from "../Sketch";

/** One of the student's blocks, set into the assembled sentence. */
function Block({ children }: { children: ReactNode }) {
  return (
    <span className="text-slate-900 underline decoration-step-mid decoration-2 underline-offset-[3px]">
      {children}
    </span>
  );
}

export default function QuestionSketch({
  plan,
  readOnly,
  onUse,
}: {
  plan: PlanReader;
  readOnly: boolean;
  /** Put the assembled sentence into the draft-question answer. */
  onUse: (sentence: string) => void;
}) {
  const kind = plan.ctx.question;
  const slots = questionFrame(plan);
  const placed = slots.filter((s) => s.value).length;
  const framing = plan.text("question", "direction");
  const discipline = plan.text("question", "field");
  const own = plan.text("question", "question");
  const built = assembleQuestion(plan);

  return (
    <div className="px-4 py-4">
      <div className="flex flex-wrap gap-1.5">
        {kind ? (
          <Tag solid>{QUESTION_KINDS[kind]}</Tag>
        ) : (
          plan.asked("question", "questionType") && (
            <OpenTag field="questionType">Choose the type of question</OpenTag>
          )
        )}
        {framing && <Tag>{beforeBracket(framing)}</Tag>}
        {discipline && <Tag>{discipline}</Tag>}
      </div>

      {slots.length > 0 && (
        <ol className="mt-4">
          {slots.map((s, i) => (
            <li key={s.key} className="relative pb-3 pl-10 last:pb-0">
              {i < slots.length - 1 && (
                <span
                  aria-hidden
                  className={`absolute bottom-0 left-[13px] top-7 border-l ${
                    s.value ? "border-step-deep" : "border-dashed border-step-mid"
                  }`}
                />
              )}
              <span
                aria-hidden
                className={`absolute left-0 top-0 grid h-7 w-7 place-items-center rounded-full font-mono text-xs font-semibold ${
                  s.value
                    ? "bg-step-deep text-white"
                    : "border border-dashed border-step-ink bg-white text-step-deep"
                }`}
              >
                {s.letter}
              </span>
              <FieldLink
                field={s.key}
                label={`${s.name}: ${s.value || "not answered yet"}. Go to this question.`}
                className="-mx-1 block w-[calc(100%+0.5rem)] rounded-sm px-1 hover:bg-step-wash"
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="font-display text-sm italic text-step-deep">{s.lead}</span>
                  <span className="font-mono text-[10px] uppercase tracking-label text-slate-500">
                    {s.name}
                  </span>
                </span>
                <span className="mt-0.5 block text-sm leading-snug text-slate-900 [overflow-wrap:anywhere]">
                  {s.value || <Blank>Not answered yet</Blank>}
                </span>
              </FieldLink>
            </li>
          ))}
        </ol>
      )}

      {slots.length > 0 && (
        <p className="mt-3 text-xs text-slate-600">
          {placed} of {slots.length} building blocks in place
          {!kind && " — choose the type of question and they will read as one sentence."}
        </p>
      )}

      {plan.asked("question", "question") && (
        <div className="mt-4 border-t border-dashed border-step-mid pt-3">
          <Part>In one sentence</Part>
          {own ? (
            <blockquote className="mt-1.5 border-l-2 border-step-ink pl-3 font-display text-[15px] italic leading-snug text-slate-800 [overflow-wrap:anywhere]">
              {own}
            </blockquote>
          ) : built ? (
            <>
              {/* The student's own words are underlined, so that they read as blocks set into the sentence. */}
              <p className="mt-1.5 text-sm leading-relaxed text-slate-700 [overflow-wrap:anywhere]">
                {built.parts.map((p, i) => (
                  <Fragment key={i}>
                    {p.sep}
                    {p.lead} <Block>{p.value}</Block>
                  </Fragment>
                ))}
                {built.time && (
                  <>
                    {" "}
                    (time frame: <Block>{built.time}</Block>)
                  </>
                )}
                ?
              </p>
              <p className="mt-1.5 text-xs text-slate-600">
                Assembled from your blocks — a starting point to put into your own words.
              </p>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => onUse(built.text)}
                  className="btn btn-secondary btn-xs mt-2"
                >
                  Use this as my draft question
                </button>
              )}
            </>
          ) : (
            <p className="mt-1.5 text-xs leading-snug text-slate-600">
              Once the blocks are in place, they are joined here into a one-sentence draft.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
