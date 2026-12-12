"use client";

// Stage 7 — the analysis, as the path the data take: who is analysed, how,
// and what comes out the other end. The last stop shows how the chosen kind
// of result is read. That small figure is an illustration of the idea, not
// the student's data, and says so.

import type { ReactNode } from "react";
import { beforeBracket, clip, sampleSummary, type PlanReader } from "@/lib/journey";
import { Blank, FieldLink, OpenTag, Part, Tag } from "../Sketch";

type Glyph = "difference" | "ratio" | "single" | "accuracy" | "prediction" | "correlation" | "agreement";

function glyphFor(measure: string): Glyph | null {
  if (/^(Mean difference|Standardized mean difference|Risk difference)/.test(measure)) return "difference";
  if (/^(Risk ratio|Odds ratio|Hazard ratio|Rate ratio)/.test(measure)) return "ratio";
  if (/^(Proportion or prevalence|Mean with)/.test(measure)) return "single";
  if (measure.startsWith("Sensitivity")) return "accuracy";
  if (measure.startsWith("Discrimination")) return "prediction";
  if (measure.startsWith("Correlation")) return "correlation";
  if (measure.startsWith("Agreement")) return "agreement";
  return null;
}

const READS: Record<Glyph, string> = {
  difference: "A difference: 0 means no difference. An interval clear of 0 points to a real one.",
  ratio: "A ratio: 1 means no difference. An interval clear of 1 points to a real one.",
  single: "One estimate with its interval: the narrower the interval, the more precise.",
  accuracy: "A test that tells people apart bows towards the top-left; the diagonal is chance.",
  prediction: "Discrimination bows away from the diagonal; calibration follows it.",
  correlation: "Points gathered around a line: the tighter, the stronger the correlation.",
  agreement: "The overlap is where the two ratings agree.",
};

const UNCHOSEN =
  "Whichever measure you choose, report the estimate with its interval, not only a p-value.";

export default function AnalysisSketch({ plan }: { plan: PlanReader }) {
  const asked = (key: string) => plan.asked("analysis", key);
  const text = (key: string) => plan.text("analysis", key);

  const who = asked("analysisPopulation") || asked("missingData");
  const test = text("primaryTest");
  const measure = text("effectMeasure");
  // Until a measure is chosen, the figure shows what any of them comes to: an
  // estimate with its interval.
  const shown: Glyph | null = measure ? glyphFor(measure) : "single";
  const stops: { title: string; body: ReactNode }[] = [];

  if (who) {
    stops.push({
      title: "Who is analysed",
      body: (
        <>
          {asked("analysisPopulation") && (
            <Line field="analysisPopulation">
              {beforeBracket(text("analysisPopulation")) || <Blank>Analysis population not chosen</Blank>}
            </Line>
          )}
          {asked("missingData") && (
            <Line field="missingData" small>
              {text("missingData") ? (
                <>Missing data: {text("missingData").toLowerCase()}</>
              ) : (
                <Blank>Missing data: not decided</Blank>
              )}
            </Line>
          )}
        </>
      ),
    });
  }

  stops.push({
    title: "How it is analysed",
    body: (
      <>
        <Line field="primaryTest">{test || <Blank>Primary analysis not chosen</Blank>}</Line>
        {asked("adjustment") && (
          <Line field="adjustment" small>
            {text("adjustment") ? clip(text("adjustment"), 80) : <Blank>Adjustment: not decided</Blank>}
          </Line>
        )}
        {asked("clustering") && (
          <Line field="clustering" small>
            {text("clustering") ? (
              <>Clustering: {clip(text("clustering"), 70).toLowerCase()}</>
            ) : (
              <Blank>Clustering: not decided</Blank>
            )}
          </Line>
        )}
        {asked("software") && (
          <Line field="software" small>
            {text("software") ? <>Software: {beforeBracket(text("software"))}</> : <Blank>Software: not chosen</Blank>}
          </Line>
        )}
      </>
    ),
  });

  if (asked("effectMeasure")) {
    stops.push({
      title: "What you report",
      body: (
        <>
          <Line field="effectMeasure">{measure || <Blank>Result measure not chosen</Blank>}</Line>
          {shown && (
            <figure className="mt-2 border border-step-soft bg-step-wash/50 px-2 pb-2 pt-1.5">
              <EffectGlyph kind={shown} />
              <figcaption className="mt-1 text-[11px] leading-snug text-slate-600">
                {measure ? READS[shown] : UNCHOSEN}{" "}
                <span className="font-medium text-slate-700">Illustration, not your data.</span>
              </figcaption>
            </figure>
          )}
        </>
      ),
    });
  }

  // What keeps the result honest.
  const guards: { field: string; label: string; value: string }[] = [
    { field: "multiplicity", label: "Multiple comparisons", value: text("multiplicity") },
    { field: "interim", label: "Interim analyses", value: text("interim") },
    { field: "subgroups", label: "Subgroups", value: text("subgroups") ? "named in advance" : "" },
    {
      field: "analysisNotes",
      label: "Assumption checks",
      value: text("analysisNotes") ? "described" : "",
    },
  ].filter((g) => asked(g.field));
  const synthesis = plan.list("analysis", "synthesis");

  const sample = sampleSummary(plan.data);
  const sized =
    sample.method && !sample.untouched && !(plan.data.skippedSteps ?? []).includes("sampleSize")
      ? sample.method.test
      : "";

  return (
    <div className="space-y-5 px-4 py-4">
      <ol>
        {stops.map((s, i) => (
          <li key={s.title} className="relative pb-4 pl-9 last:pb-0">
            {i < stops.length - 1 && (
              <>
                <span aria-hidden className="absolute bottom-1.5 left-[11px] top-6 border-l-2 border-step-deep" />
                <svg viewBox="0 0 10 8" aria-hidden className="absolute bottom-0 left-[7px] h-2 w-2.5 text-step-deep">
                  <path d="M0 0h10L5 8z" fill="currentColor" />
                </svg>
              </>
            )}
            <span
              aria-hidden
              className="absolute left-0 top-0 grid h-6 w-6 place-items-center bg-step-deep font-mono text-[11px] font-semibold text-white"
            >
              {i + 1}
            </span>
            <Part>{s.title}</Part>
            <div className="mt-1 space-y-0.5">{s.body}</div>
          </li>
        ))}
      </ol>

      {asked("synthesis") && (
        <div className="border-t border-dashed border-step-mid pt-4">
          <Part>Across the studies</Part>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {synthesis.length ? (
              synthesis.map((s) => <Tag key={s}>{clip(beforeBracket(s), 44)}</Tag>)
            ) : (
              <OpenTag field="synthesis">Heterogeneity and certainty</OpenTag>
            )}
          </div>
        </div>
      )}

      {guards.length > 0 && (
        <div className="border-t border-dashed border-step-mid pt-4">
          <Part>Safeguards</Part>
          <ul className="mt-1.5">
            {guards.map((g) => (
              <li key={g.field}>
                <FieldLink
                  field={g.field}
                  className="-mx-1 flex w-[calc(100%+0.5rem)] items-baseline gap-2 rounded-sm px-1 py-1 text-xs leading-snug hover:bg-step-wash"
                >
                  {/* Filled once the decision is made, whatever it was. */}
                  <span
                    aria-hidden
                    className={`h-2 w-2 shrink-0 translate-y-px rounded-full border border-step-deep ${
                      g.value ? "bg-step-deep" : "bg-white"
                    }`}
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="font-medium text-slate-900">{g.label}</span>
                    <span className="text-slate-600">
                      {" — "}
                      {g.value ? clip(beforeBracket(g.value), 64) : <Blank>to decide</Blank>}
                    </span>
                  </span>
                </FieldLink>
              </li>
            ))}
          </ul>
        </div>
      )}

      {sized && (
        <div className="border-t border-dashed border-step-mid pt-4">
          <Part>Does it match your sample size?</Part>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
            The sample size at stop 6 assumes this analysis:{" "}
            <span className="font-semibold text-slate-900">{sized}</span>.{" "}
            {test
              ? "If the analysis chosen here is a different kind, revisit one of the two."
              : "Choose an analysis of the same kind here."}
          </p>
        </div>
      )}
    </div>
  );
}

function Line({ field, small = false, children }: { field: string; small?: boolean; children: ReactNode }) {
  return (
    <FieldLink
      field={field}
      className={`-mx-1 block w-[calc(100%+0.5rem)] rounded-sm px-1 leading-snug hover:bg-step-wash [overflow-wrap:anywhere] ${
        small ? "text-xs text-slate-700" : "text-sm font-medium text-slate-900"
      }`}
    >
      {children}
    </FieldLink>
  );
}

/** How a result of this kind is read. Drawn, not computed: there are no data yet. */
function EffectGlyph({ kind }: { kind: Glyph }) {
  const label = "fill-slate-600 font-mono text-[8px] uppercase";
  if (kind === "difference" || kind === "ratio" || kind === "single") {
    const ref = kind === "single" ? null : kind === "ratio" ? "1" : "0";
    return (
      <svg viewBox="0 0 240 58" role="img" aria-label="Illustration: an estimate with its confidence interval" className="w-full">
        <path d="M14 40h212" className="stroke-slate-400" strokeWidth="1" />
        {[14, 67, 120, 173, 226].map((x) => (
          <path key={x} d={`M${x} 40v4`} className="stroke-slate-400" strokeWidth="1" />
        ))}
        {ref && (
          <>
            <path d="M120 8v36" className="stroke-slate-500" strokeWidth="1" strokeDasharray="3 3" />
            <text x="120" y="55" textAnchor="middle" className={label}>
              {ref} = no difference
            </text>
          </>
        )}
        <path d="M142 24h58M142 19v10M200 19v10" className="stroke-step-deep" strokeWidth="2" fill="none" />
        <rect x="165" y="18" width="12" height="12" className="fill-step-ink" />
        <text x="171" y="12" textAnchor="middle" className={label}>
          estimate · 95% CI
        </text>
      </svg>
    );
  }
  if (kind === "accuracy" || kind === "prediction") {
    return (
      <svg
        viewBox="0 0 240 74"
        role="img"
        aria-label={
          kind === "accuracy"
            ? "Illustration: a curve of sensitivity against specificity"
            : "Illustration: a discrimination curve and a calibration line"
        }
        className="w-full"
      >
        <g transform={kind === "prediction" ? "translate(26 6)" : "translate(88 6)"}>
          <rect x="0" y="0" width="56" height="56" className="fill-white stroke-slate-400" strokeWidth="1" />
          <path d="M0 56L56 0" className="stroke-slate-400" strokeWidth="1" strokeDasharray="3 3" />
          <path d="M0 56C2 22 20 6 56 0" className="stroke-step-deep" strokeWidth="2" fill="none" />
          <circle cx="13" cy="19" r="3.5" className="fill-step-ink stroke-white" strokeWidth="1.5" />
          <text x="28" y="66" textAnchor="middle" className={label}>
            {kind === "accuracy" ? "1 − specificity" : "discrimination"}
          </text>
        </g>
        {kind === "accuracy" && (
          <text x="82" y="36" textAnchor="end" className={label}>
            sensitivity
          </text>
        )}
        {kind === "prediction" && (
          <g transform="translate(150 6)">
            <rect x="0" y="0" width="56" height="56" className="fill-white stroke-slate-400" strokeWidth="1" />
            <path d="M0 56L56 0" className="stroke-slate-400" strokeWidth="1" strokeDasharray="3 3" />
            {[
              [8, 50],
              [18, 36],
              [28, 30],
              [38, 16],
              [48, 9],
            ].map(([x, y]) => (
              <circle key={x} cx={x} cy={y} r="3" className="fill-step-ink stroke-white" strokeWidth="1.5" />
            ))}
            <text x="28" y="66" textAnchor="middle" className={label}>
              calibration
            </text>
          </g>
        )}
      </svg>
    );
  }
  if (kind === "correlation") {
    return (
      <svg viewBox="0 0 240 64" role="img" aria-label="Illustration: points scattered around a rising line" className="w-full">
        <path d="M50 54h140M50 54V6" className="stroke-slate-400" strokeWidth="1" fill="none" />
        <path d="M56 48L184 12" className="stroke-step-deep" strokeWidth="1.5" strokeDasharray="4 3" />
        {[
          [62, 49],
          [76, 38],
          [88, 44],
          [101, 30],
          [114, 36],
          [127, 23],
          [141, 29],
          [155, 16],
          [170, 20],
          [180, 9],
        ].map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r="3.5" className="fill-step-ink stroke-white" strokeWidth="1.5" />
        ))}
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 240 64" role="img" aria-label="Illustration: two overlapping circles, the overlap being agreement" className="w-full">
      <circle cx="102" cy="32" r="26" className="fill-step-soft stroke-step-deep" strokeWidth="1.5" />
      <circle cx="138" cy="32" r="26" className="fill-step-soft stroke-step-deep" strokeWidth="1.5" fillOpacity="0.6" />
      <path d="M120 13.2a26 26 0 010 37.6a26 26 0 010-37.6z" className="fill-step-ink" />
      <text x="70" y="35" textAnchor="end" className={label}>
        rating 1
      </text>
      <text x="170" y="35" textAnchor="start" className={label}>
        rating 2
      </text>
    </svg>
  );
}
