"use client";

// The panel that holds a stage's sketch — the picture drawn from the student's
// own answers — and the small parts the sketches share.

import { useId, type ReactNode } from "react";
import Emblem from "./Emblem";
import type { Stage } from "./stages";

/**
 * A stage's sketch. Beside the questions on a wide screen, where it stays in
 * view while the page scrolls; above them on a narrow one, where it can be
 * folded away.
 */
export function SketchPanel({
  stage,
  open,
  onToggle,
  children,
}: {
  stage: Stage;
  /** Folded away or not, on a narrow screen. The choice is kept from stage to stage. */
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <aside
      aria-label={stage.sketch}
      data-sketch={stage.id}
      className={`${stage.theme} border border-step-mid/70 bg-white shadow-sm motion-safe:animate-stage-in`}
    >
      <div className="flex items-start justify-between gap-3 border-b border-step-soft bg-step-wash/60 px-4 py-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-label text-step-deep">
            <Emblem id={stage.id} className="h-3.5 w-3.5 shrink-0" />
            {stage.sketch}
          </h3>
          <p className="mt-1 text-xs leading-snug text-slate-600">{stage.sketchHint}</p>
        </div>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={id}
          className="btn btn-quiet btn-xs -mr-2 shrink-0 lg:hidden"
        >
          {open ? "Hide" : "Show"}
        </button>
      </div>
      <div id={id} className={open ? "" : "hidden lg:block"}>
        {children}
      </div>
    </aside>
  );
}

/** Take the student to one of the questions in the form, and put the cursor in it. */
export function goToField(key: string) {
  const el = document.getElementById(`f-${key.replace(/[^a-z0-9]/gi, "")}`);
  if (!el) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
  const target = el.matches("input, select, textarea")
    ? el
    : el.querySelector<HTMLElement>("button, input, select, textarea");
  target?.focus({ preventScroll: true });
}

const FOCUS =
  "focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

/** A part of a sketch that leads to the question it was drawn from. */
export function FieldLink({
  field,
  label,
  className = "",
  children,
}: {
  field: string;
  /** What a screen reader announces, e.g. "Population: adults with asthma". */
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={() => goToField(field)}
      aria-label={label}
      title="Go to this question"
      className={`text-left ${FOCUS} ${className}`}
    >
      {children}
    </button>
  );
}

/** A small label for something the plan has settled. */
export function Tag({ solid = false, children }: { solid?: boolean; children: ReactNode }) {
  return (
    <span
      className={`chip ${
        solid ? "border-step-deep bg-step-deep text-white" : "border-step-mid bg-step-wash text-step-deep"
      }`}
    >
      {children}
    </span>
  );
}

/** A label for something still to decide; it leads to the question. */
export function OpenTag({ field, children }: { field: string; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => goToField(field)}
      title="Go to this question"
      className={`chip border-dashed border-slate-400 bg-white text-slate-600 hover:border-step-ink hover:text-step-deep ${FOCUS}`}
    >
      {children}
    </button>
  );
}

/** The heading of one part of a sketch. */
export function Part({ children }: { children: ReactNode }) {
  return <p className="font-mono text-[10px] uppercase tracking-label text-slate-500">{children}</p>;
}

/**
 * Words that stand in for an answer that has not been given yet. On a
 * coloured ground, `inherit` keeps the colour of the text around them.
 */
export function Blank({ inherit = false, children }: { inherit?: boolean; children: ReactNode }) {
  return <span className={inherit ? "italic opacity-80" : "italic text-slate-600"}>{children}</span>;
}
