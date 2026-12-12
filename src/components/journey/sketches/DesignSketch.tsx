"use client";

// Stage 3 — the design, on a blueprint sheet: a line drawing of the design
// that was chosen, and under it a specification of the decisions that go with
// it, with the ones still open marked. Before a design is chosen, the sheet
// offers the designs that usually answer this kind of question.

import { withArticle } from "@/lib/designs";
import { QUESTION_KINDS, clip, suggestedDesigns, type PlanReader } from "@/lib/journey";
import type { FieldDef } from "@/lib/steps";
import { Blank, FieldLink, Part } from "../Sketch";
import DesignSchematic from "./DesignSchematic";

/** Names short enough for the left column of the specification. */
const SPEC: Record<string, string> = {
  dataSource: "Data",
  timeStructure: "Time",
  comparatorType: "Comparison group",
  allocationUnit: "Unit",
  randomization: "Randomization",
  concealment: "Concealment",
  blinding: "Blinding",
  controlSource: "Controls from",
  matching: "Matching",
  diagnosticSampling: "Recruitment",
  verification: "Verification",
  readerBlinding: "Readers",
  predictionAim: "Aim",
  seriesPoints: "Time points",
  reviewType: "Review type",
  searchStrategy: "Search strategy",
  screening: "Screening",
  riskOfBias: "Risk of bias",
  qualApproach: "Approach",
  qualData: "Data collected by",
  mixedDesign: "Integration",
  pilotAims: "Pilot aims",
  progression: "Progression criteria",
  constraints: "Constraints",
};

function specValue(plan: PlanReader, f: FieldDef): string {
  if (f.type === "multiselect") {
    const picked = plan.list("design", f.key).map((v) => v.replace(/\s*\(.*$/, ""));
    return picked.length > 2 ? `${picked.slice(0, 2).join(", ")} +${picked.length - 2}` : picked.join(", ");
  }
  const value = plan.text("design", f.key);
  if (!value) return "";
  return f.type === "textarea" ? "Written" : clip(value, 60);
}

export default function DesignSketch({
  plan,
  readOnly,
  onChoose,
}: {
  plan: PlanReader;
  readOnly: boolean;
  /** Set the study design to one of the suggestions. */
  onChoose: (label: string) => void;
}) {
  const info = plan.ctx.design;

  if (!info) {
    const kind = plan.ctx.question;
    const options = suggestedDesigns(kind);
    return (
      <>
        <div className="blueprint px-4 py-7 text-center">
          <svg viewBox="0 0 96 64" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden className="mx-auto h-16 w-24">
            <path d="M48 62V8" />
            <path d="M48 14h26l6 6-6 6H48z" />
            <path d="M48 32H22l-6 6 6 6h26z" strokeDasharray="4 3" />
            <path d="M36 62h24" />
          </svg>
          <p className="mt-2 font-mono text-[10px] uppercase tracking-label text-white/85">
            No design on the sheet yet
          </p>
        </div>
        <div className="px-4 py-4">
          {kind && options.length > 0 ? (
            <>
              <Part>Routes that fit {withArticle(QUESTION_KINDS[kind].toLowerCase())}</Part>
              <ul className="mt-2.5 space-y-2">
                {options.map((o) => (
                  <li key={o.label}>
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => onChoose(o.label)}
                      className="block w-full border border-step-mid bg-white px-3 py-2 text-left transition hover:border-step-ink hover:bg-step-wash focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-default disabled:hover:border-step-mid disabled:hover:bg-white"
                    >
                      <span className="block text-sm font-medium leading-snug text-slate-900">{o.label}</span>
                      <span className="mt-0.5 block text-xs leading-snug text-slate-600">{o.about}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs leading-snug text-slate-600">
                These are the designs usually chosen for this kind of question
                {readOnly ? "." : " — select one to draw it, or choose any other from the list."}
              </p>
            </>
          ) : (
            <p className="text-sm leading-snug text-slate-700">
              Choose a design from the list and it is drawn here. Not sure which? Set the type of question at stop
              1, and the designs that usually answer it are offered here.
            </p>
          )}
        </div>
      </>
    );
  }

  const rows = plan
    .fields("design")
    .filter((f) => f.key !== "design")
    .map((f) => ({
      key: f.key,
      term: SPEC[f.key] ?? clip(f.label, 28),
      value: specValue(plan, f),
      optional: f.key === "constraints" || f.key.startsWith("custom:"),
    }))
    .filter((r) => r.value || !r.optional);
  const open = rows.filter((r) => !r.value).length;

  return (
    <>
      <div className="blueprint px-3 pb-2 pt-3">
        <DesignSchematic info={info} plan={plan} />
        <div className="mt-2 flex items-end justify-between gap-3 border-t border-white/30 pt-1.5 font-mono text-[9px] uppercase leading-tight tracking-label text-white/85">
          <span className="min-w-0 [overflow-wrap:anywhere]">{info.noun}</span>
          <span className="shrink-0 text-right">Schematic · not your data</span>
        </div>
      </div>

      <div className="px-4 py-4">
        {rows.length > 0 && (
          <>
            <Part>
              Specification ·{" "}
              {open === 0 ? "all decided" : `${open} of ${rows.length} still to decide`}
            </Part>
            <dl className="mt-2 divide-y divide-step-soft border-y border-step-soft">
              {rows.map((r) => (
                <div key={r.key} className="grid grid-cols-[6.75rem_minmax(0,1fr)] items-baseline gap-2 py-1.5 text-xs leading-snug">
                  <dt className="text-slate-600">{r.term}</dt>
                  <dd className="min-w-0">
                    <FieldLink
                      field={r.key}
                      label={`${r.term}: ${r.value || "still to decide"}. Go to this question.`}
                      className="block w-full rounded-sm hover:bg-step-wash [overflow-wrap:anywhere]"
                    >
                      {r.value ? (
                        <span className="font-medium text-slate-900">{r.value}</span>
                      ) : (
                        <Blank>to decide</Blank>
                      )}
                    </FieldLink>
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
        <p className="mt-3 text-xs leading-snug text-slate-700">
          <span className="font-mono text-[10px] uppercase tracking-label text-slate-500">Report it with</span>
          <br />
          {info.guideline}
        </p>
      </div>
    </>
  );
}
