// The opening banner of a stage: its emblem, where it sits on the route, what
// is decided here, and the paper this stage's work is done on.

import type { ReactNode } from "react";
import Emblem from "./Emblem";
import type { Stage } from "./stages";

export default function StageBanner({
  stage,
  eyebrow,
  title,
  blurb,
  action,
}: {
  stage: Stage;
  /** Where this stage sits, e.g. "Section 03 / 07". */
  eyebrow: string;
  title: string;
  blurb: string;
  /** A control for the whole stage, e.g. the Skip button. */
  action?: ReactNode;
}) {
  // The last stop is the destination: ink and citron rather than a stage colour.
  const final = stage.id === "review";
  return (
    <header
      className={`${stage.theme} relative overflow-hidden border motion-safe:animate-stage-in ${
        final ? "border-brand-700 bg-brand-700" : "border-step-mid/70 bg-step-wash"
      }`}
    >
      {stage.paper && (
        <div aria-hidden className={`absolute inset-0 ${stage.paper} paper-fade`} />
      )}
      {/* The emblem again, large and faint, where the text never reaches. */}
      <Emblem
        id={stage.id}
        strokeWidth={0.8}
        className={`banner-mark pointer-events-none absolute -bottom-9 right-6 h-40 w-40 ${
          final ? "text-citron-300/30" : "text-step-ink/25"
        }`}
      />
      {!final && <div aria-hidden className="absolute inset-y-0 left-0 w-1 bg-step-ink" />}

      <div className="relative grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 px-5 py-5 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:px-6">
        <span
          aria-hidden
          className={`relative col-start-1 row-span-3 row-start-1 grid h-11 w-11 place-items-center self-start sm:row-span-2 sm:h-12 sm:w-12 ${
            final ? "bg-citron-300 text-brand-800" : "bg-step-ink text-white"
          }`}
        >
          <Emblem id={stage.id} className="h-6 w-6" />
          <span
            className={`absolute -bottom-1 -right-1 h-3 w-3 ${final ? "bg-white" : "bg-citron-300"}`}
          />
        </span>

        <div className="col-start-2 row-start-1 min-w-0">
          <p
            className={`font-mono text-[10px] uppercase tracking-label ${
              final ? "text-citron-300" : "text-step-deep"
            }`}
          >
            {eyebrow} <span aria-hidden>·</span> {stage.tagline}
          </p>
          <h2
            className={`mt-1 font-display text-2xl font-semibold leading-tight sm:text-[28px] ${
              final ? "text-white" : "text-slate-900"
            }`}
          >
            {title}
          </h2>
        </div>

        {action && (
          <div className="col-start-2 row-start-3 mt-3 justify-self-start sm:col-start-3 sm:row-start-1 sm:mt-0 sm:justify-self-end">
            {action}
          </div>
        )}

        <p
          className={`col-start-2 row-start-2 mt-2 max-w-2xl text-sm leading-relaxed sm:col-end-4 ${
            final ? "text-slate-200" : "text-slate-700"
          }`}
        >
          {blurb}
        </p>
      </div>
    </header>
  );
}
