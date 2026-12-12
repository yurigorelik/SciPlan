"use client";

// Stage 6 — the sample size at a glance, above the planner: which calculation
// is in use, the number it gives (drawn as people, with the allowance for
// dropout left hollow), and whether that number is within reach. Every figure
// comes from the planner's own arithmetic; each part leads to its place below.

import { useMemo, type ReactNode } from "react";
import { clip, dotScale, sampleSummary, type PlanReader } from "@/lib/journey";
import { fmtInt, fmtPct, type CalcSuccess, type FeasibilityResult, type Verdict } from "@/lib/stats";
import { Blank } from "../Sketch";

const VERDICTS: Record<Verdict, { label: string; text: string; bar: string; icon: "tick" | "mark" | "cross" }> = {
  comfortable: { label: "Feasible", text: "text-emerald-800", bar: "bg-emerald-500", icon: "tick" },
  tight: { label: "Just feasible", text: "text-amber-900", bar: "bg-amber-500", icon: "mark" },
  short: { label: "Short of the target", text: "text-amber-900", bar: "bg-amber-600", icon: "mark" },
  far: { label: "Not feasible as planned", text: "text-red-800", bar: "bg-red-500", icon: "cross" },
};

function goTo(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
}

export default function SampleStrip({ plan }: { plan: PlanReader }) {
  const data = plan.data;
  const s = useMemo(() => sampleSummary(data), [data]);
  const family = plan.ctx.family;
  // A review has no participants and a time series is counted in time points.
  const reachApplies = family !== "review" && family !== "timeSeries";
  const undecided = s.untouched && s.suggestion.needs !== null;
  const ownTarget = plan.text("sampleSize", "targetN");

  return (
    <ol className="grid border border-step-mid/70 bg-white shadow-sm motion-safe:animate-stage-in md:grid-cols-3">
      <Cell number="1" title="The calculation" target="size-method">
        {undecided ? (
          <p className="text-sm leading-snug">
            <Blank>Not chosen yet — it follows from your design and outcome.</Blank>
          </p>
        ) : s.method ? (
          <>
            <p className="text-sm font-medium leading-snug text-slate-900">{s.method.label}</p>
            <p className="mt-1 text-xs leading-snug text-slate-600">
              Matching analysis: {s.method.test}.
              {s.untouched && " Suggested from your plan — confirm it below."}
            </p>
          </>
        ) : (
          <>
            <p className="text-sm font-medium leading-snug text-slate-900">No formal calculation</p>
            <p className="mt-1 text-xs leading-snug text-slate-600">
              {s.suggestion.guidance?.title ?? "This design is sized by judgement — the guidance is below."}
            </p>
          </>
        )}
      </Cell>

      <Cell number="2" title="The number" target="size-number" divided>
        {s.outcome?.ok ? (
          <SampleNumber outcome={s.outcome} untouched={s.untouched} existing={plan.ctx.existingData} />
        ) : s.outcome ? (
          <p className="text-sm leading-snug">
            <Blank>
              {s.outcome.incomplete
                ? `Not worked out yet — ${s.outcome.errors.length === 1 ? "one input is" : `${s.outcome.errors.length} inputs are`} still needed.`
                : "Check the inputs below — one of them cannot be right."}
            </Blank>
          </p>
        ) : ownTarget ? (
          <p className="text-sm leading-snug text-slate-900 [overflow-wrap:anywhere]">{clip(ownTarget, 140)}</p>
        ) : family === "review" ? (
          <p className="text-sm leading-snug text-slate-600">Every study that meets your criteria.</p>
        ) : (
          <p className="text-sm leading-snug">
            <Blank>Set by judgement — say what you will aim for, and why, below.</Blank>
          </p>
        )}
      </Cell>

      <Cell number="3" title="Within reach?" target="size-reach" divided disabled={!reachApplies}>
        {!reachApplies ? (
          <p className="text-sm leading-snug text-slate-600">
            {family === "review"
              ? "Not a question for a review: it includes the studies that exist."
              : "Not a question of recruitment: a time series is counted in time points."}
          </p>
        ) : s.feasibility?.ok ? (
          <Reach result={s.feasibility} />
        ) : s.reach?.ok ? (
          <>
            <p className="text-sm font-medium leading-snug text-slate-900">
              About {fmtInt(s.reach.achievable)} expected
            </p>
            <p className="mt-1 text-xs leading-snug text-slate-600">{clip(s.reach.workings, 150)}</p>
          </>
        ) : (
          <p className="text-sm leading-snug">
            <Blank>
              {plan.ctx.existingData
                ? "Not checked yet — say how many records you have."
                : "Not checked yet — say how many people you can expect to recruit."}
            </Blank>
          </p>
        )}
      </Cell>
    </ol>
  );
}

function Cell({
  number,
  title,
  target,
  divided = false,
  disabled = false,
  children,
}: {
  number: string;
  title: string;
  /** The part of the planner this leads to. */
  target: string;
  divided?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  const head = (
    <>
      <span
        aria-hidden
        className="grid h-5 w-5 shrink-0 place-items-center bg-step-deep font-mono text-[10px] font-semibold text-white"
      >
        {number}
      </span>
      <span className="font-mono text-[10px] uppercase tracking-label text-step-deep">{title}</span>
    </>
  );
  return (
    <li className={`relative px-4 py-3.5 ${divided ? "border-t border-step-soft md:border-l md:border-t-0" : ""}`}>
      {divided && (
        <svg
          viewBox="0 0 10 20"
          aria-hidden
          className="absolute -left-[5px] top-4 hidden h-5 w-2.5 text-step-mid md:block"
        >
          <path d="M0 0l10 10L0 20z" className="fill-white" />
          <path d="M0 0l10 10L0 20" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      )}
      {disabled ? (
        <p className="flex items-center gap-2">{head}</p>
      ) : (
        <button
          type="button"
          onClick={() => goTo(target)}
          title="Go to this part of the planner"
          className="flex items-center gap-2 rounded-sm hover:underline focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {head}
        </button>
      )}
      <div className="mt-2.5">{children}</div>
    </li>
  );
}

/** The sample as dots: filled for the people analysed, hollow for the allowance on top. */
function SampleNumber({
  outcome,
  untouched,
  existing,
}: {
  outcome: CalcSuccess;
  /** The student has not used the calculator: the number comes from its starting values. */
  untouched: boolean;
  existing: boolean;
}) {
  const unit = outcome.unit.split(",")[0];
  const { per } = dotScale(outcome.totalRecruit, 96);
  const allowance = outcome.dropout > 0 && outcome.totalRecruit > outcome.totalAnalysed;
  const several = outcome.groups.length > 1;
  return (
    <>
      <p className="leading-none">
        <span className="font-display text-3xl font-semibold text-slate-900">{fmtInt(outcome.totalRecruit)}</span>{" "}
        <span className="text-sm text-slate-700">
          {unit} {existing ? "needed" : "to recruit"}
        </span>
      </p>
      {untouched && (
        <p className="mt-1 text-xs leading-snug text-slate-600">
          From the starting values — replace them with your own below.
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-3">
        {outcome.groups.map((g) => {
          const filled = Math.max(1, Math.round(g.analysed / per));
          const all = Math.max(filled, Math.round(g.recruit / per));
          return (
            <div key={g.label} className="min-w-0">
              {several && (
                <p className="mb-1 text-xs leading-none text-slate-700">
                  <span className="font-medium text-slate-900">{fmtInt(g.recruit)}</span> {g.label.toLowerCase()}
                </p>
              )}
              <div
                role="img"
                aria-label={`${fmtInt(g.recruit)} ${several ? g.label.toLowerCase() : unit}, of which ${fmtInt(g.analysed)} in the analysis`}
                className="flex max-w-[13.5rem] flex-wrap gap-[3px]"
              >
                {Array.from({ length: all }, (_, i) => (
                  <span
                    key={i}
                    className={`h-[7px] w-[7px] rounded-full ${
                      i < filled ? "bg-step-ink" : "border border-step-ink bg-white"
                    }`}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] leading-none text-slate-600">
        <span>{per === 1 ? `One dot for each of the ${unit}` : `Each dot: ${fmtInt(per)} ${unit}`}</span>
        {allowance && (
          <>
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="h-[7px] w-[7px] rounded-full bg-step-ink" />
              analysed
            </span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="h-[7px] w-[7px] rounded-full border border-step-ink bg-white" />
              {fmtPct(outcome.dropout, 0)} allowance {existing ? "for unusable data" : "for dropout"}
            </span>
          </>
        )}
      </p>
    </>
  );
}

/** Expected against needed, as a meter with its verdict spelled out. */
function Reach({ result }: { result: FeasibilityResult }) {
  const look = VERDICTS[result.verdict];
  const share = Math.max(0, Math.min(1, result.ratio));
  // Records that already exist are counted, not forecast.
  const have = result.perMonth === null ? "available" : "expected";
  return (
    <>
      <p className={`flex items-center gap-1.5 text-sm font-semibold leading-snug ${look.text}`}>
        <VerdictIcon kind={look.icon} />
        {look.label}
      </p>
      <div
        role="img"
        aria-label={`${fmtInt(result.achievable)} ${result.basis} ${have} against ${fmtInt(result.required)} needed`}
        className="mt-2.5"
      >
        <div className="h-2.5 border border-slate-300 bg-white p-px">
          <div className={`h-full ${look.bar}`} style={{ width: `${share * 100}%` }} />
        </div>
        <div className="mt-1 flex justify-between gap-3 text-[11px] leading-tight text-slate-600">
          <span>
            <span className="font-medium text-slate-900">{fmtInt(result.achievable)}</span> {have}
          </span>
          <span>
            <span className="font-medium text-slate-900">{fmtInt(result.required)}</span> {result.basis} needed
          </span>
        </div>
      </div>
    </>
  );
}

function VerdictIcon({ kind }: { kind: "tick" | "mark" | "cross" }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className="h-4 w-4 shrink-0"
    >
      <circle cx="8" cy="8" r="7" strokeWidth="1.5" />
      {kind === "tick" && <path d="M4.8 8.3l2.2 2.2 4.2-4.6" />}
      {kind === "mark" && <path d="M8 4.5v4.2M8 11.3v.2" />}
      {kind === "cross" && <path d="M5.4 5.4l5.2 5.2M10.6 5.4l-5.2 5.2" />}
    </svg>
  );
}
