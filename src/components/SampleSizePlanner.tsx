"use client";

// The sample-size and feasibility part of a plan.
//
// It reads top to bottom as three questions a researcher actually asks:
//   1. Which calculation fits my study?
//   2. How many people do I need, in which groups?
//   3. Can I really get that many?
//
// Everything typed here is stored with the plan, so the same numbers reach the
// AI review and the protocol without being retyped.

import { useId, useMemo, useState } from "react";
import { planContext, type PlanData } from "@/lib/steps";
import {
  COMMON_DEFAULTS,
  FAMILIES,
  FEASIBILITY_DEFAULTS,
  METHODS,
  RECRUITMENT_BENCHMARK,
  asCalcState,
  asFeasibilityState,
  assessFeasibility,
  calculate,
  defaultFeasibilityState,
  estimateReach,
  exampleFor,
  fmtInt,
  fmtPct,
  groupNames,
  methodSpec,
  parseNumber,
  sampleWording,
  visibleCalcFields,
  type CalcContext,
  type CalcError,
  type CalcField,
  type CalcOutcome,
  type CalcState,
  type CalcSuccess,
  type FeasibilityMode,
  type FeasibilityOutcome,
  type FeasibilityState,
  type GroupNames,
  type Hypothesis,
  type MethodId,
  type MethodSpec,
  type SampleWording,
  type Values,
  type Verdict,
} from "@/lib/stats";
import {
  calcContextFor,
  feasibilityModeFor,
  initialCalcState,
  suggestMethod,
  type Source,
  type Suggestion,
} from "@/lib/planCalc";

/** The ICC benchmark quoted next to the intracluster-correlation box. */
const ICC_SOURCE: Source = {
  label: "Adams et al., J Clin Epidemiol 2004",
  doi: "10.1016/j.jclinepi.2003.12.013",
};

const HYPOTHESES: Record<Hypothesis, { label: string; hint: string }> = {
  superiority: {
    label: "Show a difference",
    hint: "The usual aim: one group does better or worse than the other (superiority).",
  },
  noninferiority: {
    label: "Show it is not worse",
    hint: "The new option is acceptably close to the standard one — not worse by more than a margin you fix in advance (non-inferiority).",
  },
  equivalence: {
    label: "Show they are the same",
    hint: "The two options differ by less than a margin in either direction (equivalence).",
  },
};

const VERDICTS: Record<Verdict, { label: string; box: string; bar: string; text: string }> = {
  comfortable: {
    label: "Feasible",
    box: "border-emerald-300 bg-emerald-50",
    bar: "bg-emerald-500",
    text: "text-emerald-800",
  },
  tight: {
    label: "Just feasible",
    box: "border-amber-300 bg-amber-50",
    bar: "bg-amber-500",
    text: "text-amber-900",
  },
  short: {
    label: "Short of the target",
    box: "border-amber-400 bg-amber-50",
    bar: "bg-amber-600",
    text: "text-amber-900",
  },
  far: {
    label: "Not feasible as planned",
    box: "border-red-300 bg-red-50",
    bar: "bg-red-500",
    text: "text-red-800",
  },
};

function doiUrl(doi: string): string {
  return `https://doi.org/${encodeURI(doi).replace(/</g, "%3C").replace(/>/g, "%3E")}`;
}

/** Replace {idx} and {ref} with the names of the study's two groups. */
function named(text: string, g: GroupNames): string {
  return text.replace(/\{idx\}/g, g.idx).replace(/\{ref\}/g, g.ref);
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function isBlank(v: string | undefined): boolean {
  return (v ?? "").trim() === "";
}

/** What the allowance on top of the analyzed sample is for, after "10% …". */
function lossWords(kind: MethodSpec["kind"], existingData: boolean): string {
  if (existingData) return "with missing or unusable data";
  return kind === "estimate" ? "non-response or unusable data" : "dropout";
}

/** The calculated sample in one or two sentences, for the "final target sample size" answer. */
function plannedSampleText(r: CalcSuccess, existingData: boolean): string {
  const unit = r.unit.split(",")[0];
  const split =
    r.kind === "compare" && r.groups.length > 1
      ? `: ${r.groups
          .map(
            (g) =>
              `${fmtInt(g.recruit)} ${g.label.toLowerCase()}${g.clusters ? ` (${fmtInt(g.clusters)} clusters)` : ""}`,
          )
          .join(", ")}`
      : "";
  const clusters = r.clusters ? ` in ${fmtInt(r.clusters)} clusters` : "";
  const dropout =
    r.dropout > 0
      ? ` This allows for ${fmtPct(r.dropout)} ${lossWords(r.kind, existingData)}; ${fmtInt(r.totalAnalysed)} are needed in the analysis.`
      : "";
  const events = r.events ? ` About ${fmtInt(r.events)} events are required.` : "";
  return `${fmtInt(r.totalRecruit)} ${unit} in total${clusters}${split}.${dropout}${events}`;
}

export default function SampleSizePlanner({
  data,
  readOnly,
  onCalcChange,
  onFeasibilityChange,
  onUsePlanned,
}: {
  data: PlanData;
  readOnly: boolean;
  onCalcChange: (calc: CalcState) => void;
  onFeasibilityChange: (feasibility: FeasibilityState) => void;
  /** Put the calculated sample into the plan's "final target sample size" answer. */
  onUsePlanned?: (text: string) => void;
}) {
  // What is stored with the plan wins. Until the researcher has touched the
  // calculator, it follows the plan: the method suggested for the design, and
  // anything an older plan recorded in the questions this screen replaced.
  const storedCalc = useMemo(() => asCalcState(data.calc), [data.calc]);
  const startingCalc = useMemo(() => (storedCalc ? null : initialCalcState(data)), [storedCalc, data]);
  const calc = storedCalc ?? startingCalc ?? initialCalcState(data);

  const storedFeasibility = useMemo(() => asFeasibilityState(data.feasibility), [data.feasibility]);
  const startingMode = feasibilityModeFor(data);
  const startingFeasibility = useMemo(() => defaultFeasibilityState(startingMode), [startingMode]);
  const feasibility = storedFeasibility ?? startingFeasibility;

  const suggestion = useMemo(() => suggestMethod(data), [data]);
  // Group names and the like: a new object only when its content changes, so
  // typing elsewhere in the plan does not redo the calculation.
  const ctxKey = JSON.stringify(calcContextFor(data));
  const ctx = useMemo(() => JSON.parse(ctxKey) as CalcContext, [ctxKey]);
  const family = planContext(data).family;
  const wording = useMemo(() => sampleWording(ctx), [ctx]);
  // A review has no participants and a time series is counted in time points:
  // recruitment arithmetic would mean nothing for either.
  const showFeasibility = family !== "review" && family !== "timeSeries";
  // Nothing chosen yet and nothing to go on: ask, rather than assert "no calculation".
  const undecided = !storedCalc && suggestion.needs !== null;

  const spec = methodSpec(calc.method);
  const names = groupNames(calc.method, ctx);
  const values = useMemo(() => calc.inputs[calc.method] ?? {}, [calc]);
  const outcome = useMemo(() => calculate(calc, ctx), [calc, ctx]);
  const fields = visibleCalcFields(spec, withDefaults(spec, values), calc.hypothesis);

  const errorFor = (key: string): CalcError | undefined =>
    outcome.ok ? undefined : outcome.errors.find((e) => e.field === key);

  // ── edits ──

  const setMethod = (method: MethodId) => {
    const next = methodSpec(method);
    onCalcChange({
      ...calc,
      method,
      hypothesis: next.hypotheses.includes(calc.hypothesis) ? calc.hypothesis : "superiority",
    });
  };
  const setHypothesis = (hypothesis: Hypothesis) => onCalcChange({ ...calc, hypothesis });
  const setInput = (key: string, value: string) =>
    onCalcChange({
      ...calc,
      inputs: { ...calc.inputs, [calc.method]: { ...values, [key]: value } },
    });
  const setCommon = (patch: Values) => onCalcChange({ ...calc, common: { ...calc.common, ...patch } });
  const applySuggestion = () =>
    onCalcChange({
      ...calc,
      method: suggestion.method,
      hypothesis: suggestion.hypothesis,
      common: { ...calc.common, ...suggestion.common },
    });
  const example = exampleFor(spec, calc.hypothesis);
  const loadExample = () =>
    onCalcChange({
      ...calc,
      common: { ...calc.common, ...(example.common ?? {}) },
      inputs: { ...calc.inputs, [calc.method]: { ...example.values } },
    });
  const clearInputs = () => onCalcChange({ ...calc, inputs: { ...calc.inputs, [calc.method]: {} } });

  const hasInputs = Object.values(values).some((v) => !isBlank(v));
  const followsSuggestion =
    suggestion.method === calc.method &&
    (suggestion.method === "none" || suggestion.hypothesis === calc.hypothesis);

  return (
    <div className="border-b border-slate-200">
      {/* ── 1 · which calculation ── */}
      <section id="size-method" className="scroll-mt-24 px-6 py-6">
        <StageHeading
          number="1"
          title="Which calculation fits your study?"
          lead="SciPlan picks a calculation from the design and the type of outcome in your plan. You can always choose a different one."
        />

        <SuggestionPanel
          suggestion={suggestion}
          inUse={followsSuggestion}
          readOnly={readOnly}
          onApply={applySuggestion}
        />

        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <div>
            <label htmlFor="calc-method" className="field-label">
              Calculation
            </label>
            <select
              id="calc-method"
              value={undecided ? "" : calc.method}
              onChange={(e) => e.target.value && setMethod(e.target.value as MethodId)}
              disabled={readOnly}
              className="field mt-1.5"
            >
              {undecided && <option value="">— Choose a calculation —</option>}
              {FAMILIES.map((fam) => (
                <optgroup key={fam} label={fam}>
                  {METHODS.filter((m) => m.family === fam).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {!undecided && (
              <p className="mt-2 text-xs leading-relaxed text-slate-500">{spec.blurb}</p>
            )}
            {!undecided && spec.test && (
              <p className="mt-1 text-xs text-slate-500">
                <span className="font-medium text-slate-600">Matching analysis:</span> {spec.test}.
              </p>
            )}
          </div>

          {!undecided && spec.hypotheses.length > 1 && (
            <fieldset>
              <legend className="field-label">What do you want to show?</legend>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {spec.hypotheses.map((h) => {
                  const on = calc.hypothesis === h;
                  return (
                    <button
                      key={h}
                      type="button"
                      aria-pressed={on}
                      disabled={readOnly}
                      onClick={() => setHypothesis(h)}
                      className={`rounded-sm border px-3 py-1.5 text-sm transition disabled:opacity-60 ${
                        on
                          ? "border-brand-700 bg-brand-700 text-white"
                          : "border-slate-300 bg-white text-slate-600 hover:border-brand-700 hover:text-brand-800"
                      }`}
                    >
                      {HYPOTHESES[h].label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-500">
                {HYPOTHESES[calc.hypothesis].hint}
              </p>
            </fieldset>
          )}
        </div>
      </section>

      {/* ── 2 · how many ── */}
      {undecided ? (
        <section id="size-number" className="scroll-mt-24 border-t border-slate-200 px-6 py-6">
          <StageHeading
            number="2"
            title="How many do you need?"
            lead="Choose a calculation above — or finish the design and the outcome type, and SciPlan will suggest one."
          />
        </section>
      ) : spec.kind === "none" ? (
        <section id="size-number" className="scroll-mt-24 border-t border-slate-200 px-6 py-6">
          <StageHeading
            number="2"
            title="How will you justify the sample?"
            lead="SciPlan has no calculation for this study. This is what its sample depends on, and what reviewers will expect you to explain."
          />
          <NoCalculation suggestion={suggestion} />
        </section>
      ) : (
        <section id="size-number" className="scroll-mt-24 border-t border-slate-200 px-6 py-6">
          <StageHeading
            number="2"
            title="How many do you need?"
            lead="Enter what you expect to find. The result updates as you type."
          />
          <div className="mt-5 grid gap-8 lg:grid-cols-2">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="eyebrow text-slate-700">What you expect</h4>
                {!readOnly &&
                  (hasInputs ? (
                    <button type="button" onClick={clearInputs} className="btn btn-quiet btn-xs">
                      Clear these numbers
                    </button>
                  ) : (
                    <button type="button" onClick={loadExample} className="btn btn-secondary btn-xs">
                      Fill in a worked example
                    </button>
                  ))}
              </div>
              {!hasInputs && example.note && (
                <p className="mt-2 text-xs text-slate-500">
                  <span className="font-medium text-slate-600">Example:</span> {example.note}
                </p>
              )}

              <div className="mt-3 space-y-4">
                {fields.map((f) => (
                  <CalcInput
                    key={`${calc.method}:${f.key}`}
                    field={f}
                    names={names}
                    value={values[f.key]}
                    error={errorFor(f.key)}
                    disabled={readOnly}
                    onChange={(v) => setInput(f.key, v)}
                  />
                ))}
              </div>

              <StudySettings
                spec={spec}
                calc={calc}
                names={names}
                existingData={!!ctx.existingData}
                readOnly={readOnly}
                errorFor={errorFor}
                onChange={setCommon}
              />
            </div>

            <div className="lg:sticky lg:top-20 lg:self-start">
              <ResultPanel
                outcome={outcome}
                spec={spec}
                names={names}
                wording={wording}
                existingData={!!ctx.existingData}
                planned={typeof data.answers.sampleSize?.targetN === "string" ? data.answers.sampleSize.targetN : ""}
                onUsePlanned={readOnly ? undefined : onUsePlanned}
              />
            </div>
          </div>
        </section>
      )}

      {/* ── 3 · can you get them ── */}
      {showFeasibility && (
        <section id="size-reach" className="scroll-mt-24 border-t border-slate-200 px-6 py-6">
          <StageHeading
            number="3"
            title="Can you get that many?"
            lead="A sample size is only useful if it can be reached. Enter what your setting can realistically deliver."
          />
          <FeasibilityPanel
            feasibility={feasibility}
            calc={calc}
            outcome={outcome}
            ctx={ctx}
            undecided={undecided}
            readOnly={readOnly}
            onChange={onFeasibilityChange}
          />
        </section>
      )}

      <p className="border-t border-slate-100 bg-slate-50 px-6 py-3 text-xs text-slate-500">
        These numbers are saved with your plan and passed, unchanged, to the AI review and the
        protocol. They are planning estimates — have a statistician check them before you submit
        a protocol.
      </p>
    </div>
  );
}

/** A method's inputs with the defaults filled in, as the calculator reads them. */
function withDefaults(spec: MethodSpec, values: Values): Values {
  const out: Values = {};
  for (const f of spec.fields) if (f.def !== undefined) out[f.key] = f.def;
  for (const [k, v] of Object.entries(values)) if (!isBlank(v)) out[k] = v;
  return out;
}

// ───────────────────────── headings and notices ─────────────────────────

function StageHeading({ number, title, lead }: { number: string; title: string; lead: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center bg-step-deep font-mono text-xs font-semibold text-white">
        {number}
      </span>
      <div>
        <h3 className="font-display text-lg font-semibold leading-snug text-slate-900">{title}</h3>
        <p className="mt-0.5 max-w-2xl text-sm leading-relaxed text-slate-600">{lead}</p>
      </div>
    </div>
  );
}

function Sources({ sources }: { sources: Source[] }) {
  if (!sources.length) return null;
  return (
    <p className="mt-3 text-xs text-slate-500">
      <span className="font-medium text-slate-600">Sources:</span>{" "}
      {sources.map((s, i) => (
        <span key={s.doi}>
          {i > 0 && "; "}
          <a
            href={doiUrl(s.doi)}
            target="_blank"
            rel="noreferrer"
            className="underline decoration-slate-300 underline-offset-2 hover:text-brand-800 hover:decoration-brand-700"
          >
            {s.label}
          </a>
        </span>
      ))}
    </p>
  );
}

function SuggestionPanel({
  suggestion,
  inUse,
  readOnly,
  onApply,
}: {
  suggestion: Suggestion;
  inUse: boolean;
  readOnly: boolean;
  onApply: () => void;
}) {
  if (suggestion.needs) {
    return (
      <div className="mt-4 border border-dashed border-slate-300 bg-slate-50 px-4 py-3">
        <p className="eyebrow">No suggestion yet</p>
        <p className="mt-1 text-sm leading-relaxed text-slate-700">{suggestion.needs}</p>
        <p className="mt-1 text-xs text-slate-500">
          Until then, pick the calculation yourself from the list below.
        </p>
      </div>
    );
  }

  const none = suggestion.method === "none";
  const title = none ? suggestion.reason : methodSpec(suggestion.method).label;
  return (
    <div className="mt-4 border border-citron-400 bg-citron-50 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow text-citron-800">Suggested for your study</p>
          <p className="mt-1 font-medium leading-snug text-slate-900">{title}</p>
        </div>
        {inUse ? (
          <span className="chip shrink-0 border-emerald-300 bg-white text-emerald-700">
            ✓ In use
          </span>
        ) : (
          !readOnly && (
            <button type="button" onClick={onApply} className="btn btn-primary btn-xs shrink-0">
              {none ? "Use no calculation" : "Use this calculation"}
            </button>
          )
        )}
      </div>
      {!none && <p className="mt-1.5 text-sm leading-relaxed text-slate-700">{suggestion.reason}</p>}
      {suggestion.notes.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-slate-700">
          {suggestion.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {!none && <Sources sources={suggestion.sources} />}
    </div>
  );
}

function NoCalculation({ suggestion }: { suggestion: Suggestion }) {
  const guidance = suggestion.guidance;
  return (
    <div className="mt-4 max-w-3xl">
      {guidance ? (
        <>
          <p className="font-medium text-slate-900">{guidance.title}</p>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700">
            {guidance.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <Sources sources={guidance.sources} />
        </>
      ) : (
        <p className="text-sm leading-relaxed text-slate-700">{methodSpec("none").blurb}</p>
      )}
      <p className="mt-3 text-sm leading-relaxed text-slate-600">
        Write the planned sample, and how you will judge that it is enough, in the questions
        below.
      </p>
    </div>
  );
}

// ───────────────────────── inputs ─────────────────────────

function NumberBox({
  id,
  value,
  onChange,
  disabled,
  placeholder,
  unit,
  invalid,
  describedBy,
  width = "w-32",
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  placeholder?: string;
  unit?: string;
  invalid?: boolean;
  describedBy?: string;
  width?: string;
}) {
  return (
    <span className="inline-flex items-center gap-2">
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={`field ${width} ${invalid ? "border-red-400 focus:border-red-500" : ""}`}
      />
      {unit && <span className="text-sm text-slate-500">{unit}</span>}
    </span>
  );
}

function FieldError({ id, error }: { id: string; error?: CalcError }) {
  if (!error) return null;
  return (
    <p id={id} className="mt-1 text-xs font-medium text-red-700">
      {error.message}
    </p>
  );
}

function CalcInput({
  field,
  names,
  value,
  error,
  disabled,
  onChange,
}: {
  field: CalcField;
  names: GroupNames;
  value: string | undefined;
  error?: CalcError;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  const id = useId();
  const label = capitalize(named(field.label, names));
  const typed = value ?? "";
  // A box that is simply still empty is not an error yet: it is listed under
  // "Still needed" in the result instead.
  const invalid = !!error && !isBlank(typed);
  const helpId = `${id}-help`;
  const errId = `${id}-err`;

  if (field.type === "select") {
    const current = isBlank(typed) ? (field.def ?? "") : typed;
    return (
      <fieldset>
        <legend className="field-label">{label}</legend>
        <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{named(field.help, names)}</p>
        <div className="mt-1.5 space-y-1">
          {field.options?.map((o) => (
            <label key={o.value} className="flex cursor-pointer items-start gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name={id}
                value={o.value}
                checked={current === o.value}
                onChange={() => onChange(o.value)}
                disabled={disabled}
                className="mt-0.5 accent-[#1a1a15]"
              />
              <span>{capitalize(o.label)}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }

  return (
    <div>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <p id={helpId} className="mt-0.5 text-xs leading-relaxed text-slate-500">
        {named(field.help, names)}
      </p>
      <div className="mt-1.5">
        <NumberBox
          id={id}
          value={value === undefined ? (field.def ?? "") : typed}
          onChange={onChange}
          disabled={disabled}
          placeholder={field.def ?? field.placeholder}
          unit={field.unit}
          invalid={invalid}
          describedBy={invalid ? `${helpId} ${errId}` : helpId}
          width={field.type === "list" ? "w-56" : "w-32"}
        />
      </div>
      {invalid && <FieldError id={errId} error={error} />}
      {field.tip && (
        <details className="mt-1.5 text-xs text-slate-500">
          <summary className="cursor-pointer select-none font-medium text-slate-600 hover:text-brand-800">
            Where do I find this?
          </summary>
          <p className="mt-1 leading-relaxed">{named(field.tip, names)}</p>
        </details>
      )}
    </div>
  );
}

/** A small numeric setting with its label and help. */
function Setting({
  label,
  help,
  children,
}: {
  label: React.ReactNode;
  help?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="field-label">{label}</div>
      {help && <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{help}</p>}
      <div className="mt-1.5">{children}</div>
    </div>
  );
}

function Choice({
  options,
  value,
  disabled,
  onChange,
  label,
}: {
  options: { value: string; label: string }[];
  value: string;
  disabled: boolean;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={`rounded-sm border px-2.5 py-1.5 text-xs transition disabled:opacity-60 ${
              on
                ? "border-brand-700 bg-brand-700 text-white"
                : "border-slate-300 bg-white text-slate-600 hover:border-brand-700 hover:text-brand-800"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function StudySettings({
  spec,
  calc,
  names,
  existingData,
  readOnly,
  errorFor,
  onChange,
}: {
  spec: MethodSpec;
  calc: CalcState;
  names: GroupNames;
  existingData: boolean;
  readOnly: boolean;
  errorFor: (key: string) => CalcError | undefined;
  onChange: (patch: Values) => void;
}) {
  const id = useId();
  const c = { ...COMMON_DEFAULTS, ...calc.common } as Record<string, string>;
  const compare = spec.kind === "compare";
  const estimate = spec.kind === "estimate";
  // An F test has no direction, so one- or two-sided does not arise.
  const hasSides = compare && calc.method !== "anova" && calc.method !== "regression";
  // These are always tested one-sided; the level used is alpha divided by the sides chosen.
  const oneSidedTest = calc.hypothesis !== "superiority" || calc.method === "oneProportion";
  const alpha = parseNumber(c.alpha);
  const oneSidedLevel = Number.isFinite(alpha) ? alpha / (c.sides === "1" ? 1 : 2) : NaN;
  const multiArm = spec.arms && calc.hypothesis === "superiority";
  const arms = parseNumber(c.arms);
  const clustered = spec.cluster && c.cluster === "yes";

  const box = (key: string, unit?: string, placeholder?: string, width = "w-24") => (
    <>
      <NumberBox
        id={`${id}-${key}`}
        value={c[key] ?? ""}
        onChange={(v) => onChange({ [key]: v })}
        disabled={readOnly}
        unit={unit}
        placeholder={COMMON_DEFAULTS[key] || placeholder}
        invalid={!!errorFor(key) && !isBlank(c[key])}
        width={width}
      />
      {!isBlank(c[key]) && <FieldError id={`${id}-${key}-err`} error={errorFor(key)} />}
    </>
  );

  return (
    <div className="mt-6 border-t border-slate-200 pt-5">
      <h4 className="eyebrow text-slate-700">Study settings</h4>
      <p className="mt-1 text-xs text-slate-500">
        The conventional values are filled in. Change them only if you have a reason to.
      </p>

      <div className="mt-3 grid gap-x-6 gap-y-4 sm:grid-cols-2">
        {compare && (
          <Setting
            label={<label htmlFor={`${id}-power`}>Power</label>}
            help="The chance of detecting the effect if it is real. 80% is the usual minimum; 90% is common for trials."
          >
            {box("power", "%")}
          </Setting>
        )}
        {compare && (
          <Setting
            label={<label htmlFor={`${id}-alpha`}>Significance level (α)</label>}
            help="The accepted chance of a false-positive result. 0.05 is conventional."
          >
            {box("alpha")}
          </Setting>
        )}
        {hasSides && (
          <Setting
            label="Test"
            help={
              oneSidedTest
                ? Number.isFinite(oneSidedLevel)
                  ? `This comparison is always tested in one direction. With the level above it is tested at a one-sided ${oneSidedLevel.toLocaleString("en-US", { maximumFractionDigits: 4 })}.`
                  : "This comparison is always tested in one direction."
                : "Two-sided unless a difference in the other direction would truly be ignored."
            }
          >
            <Choice
              label="One- or two-sided test"
              value={c.sides === "1" ? "1" : "2"}
              disabled={readOnly}
              onChange={(v) => onChange({ sides: v })}
              options={
                oneSidedTest
                  ? [
                      { value: "2", label: "Level is two-sided (halved for the test)" },
                      { value: "1", label: "Level is one-sided" },
                    ]
                  : [
                      { value: "2", label: "Two-sided" },
                      { value: "1", label: "One-sided" },
                    ]
              }
            />
          </Setting>
        )}
        {estimate && (
          <Setting
            label={<label htmlFor={`${id}-conf`}>Confidence level</label>}
            help="How sure the interval should be. 95% is conventional."
          >
            {box("conf", "%")}
          </Setting>
        )}
        <Setting
          label={
            <label htmlFor={`${id}-dropout`}>
              {existingData
                ? "Unusable or incomplete records"
                : compare
                  ? "Expected dropout"
                  : "Non-response or unusable data"}
            </label>
          }
          help={
            existingData
              ? "Records that will turn out to lack the exposure, the outcome or a key covariate. The number needed is increased to allow for them."
              : compare
                ? "People recruited who will not give a usable outcome: withdrawals, loss to follow-up, missing data. The number to recruit is increased to allow for them."
                : "People approached or included who will not give usable data: non-response, missing measurements. The number to recruit is increased to allow for them."
          }
        >
          {box("dropout", "%")}
        </Setting>

        {spec.ratio && (
          <Setting
            label={`Group sizes — ${names.idx} : ${names.ref}`}
            help={
              calc.method === "caseControl"
                ? "1 : 1 is one control per case. More controls per case (1 : 2, 1 : 3) reduce the number of cases needed, with little gain beyond four."
                : "1 : 1 is the most efficient. Use another ratio if the groups cannot be equal — for example 1 : 3 if a quarter of people are exposed."
            }
          >
            <span className="inline-flex items-center gap-2">
              <NumberBox
                id={`${id}-ratioIdx`}
                value={c.ratioIdx ?? ""}
                onChange={(v) => onChange({ ratioIdx: v })}
                disabled={readOnly}
                placeholder={COMMON_DEFAULTS.ratioIdx}
                invalid={!!errorFor("ratioIdx")}
                width="w-16"
              />
              <span className="text-slate-500">:</span>
              <NumberBox
                id={`${id}-ratioRef`}
                value={c.ratioRef ?? ""}
                onChange={(v) => onChange({ ratioRef: v })}
                disabled={readOnly}
                placeholder={COMMON_DEFAULTS.ratioRef}
                invalid={!!errorFor("ratioRef")}
                width="w-16"
              />
            </span>
            <span className="sr-only">
              <label htmlFor={`${id}-ratioIdx`}>Relative size of the {names.idx} group</label>
              <label htmlFor={`${id}-ratioRef`}>Relative size of the {names.ref} group</label>
            </span>
            <FieldError id={`${id}-ratio-err`} error={errorFor("ratioIdx") ?? errorFor("ratioRef")} />
          </Setting>
        )}

        {multiArm && (
          <Setting
            label={<label htmlFor={`${id}-arms`}>Number of groups</label>}
            help={`Including the ${names.ref} group. With three or more, each ${names.idx} group is compared with the ${names.ref} group.`}
          >
            {box("arms", "groups", undefined, "w-16")}
            {Number.isFinite(arms) && arms > 2 && (
              <label className="mt-2 flex cursor-pointer items-start gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={c.adjustArms === "yes"}
                  onChange={(e) => onChange({ adjustArms: e.target.checked ? "yes" : "no" })}
                  disabled={readOnly}
                  className="mt-0.5 accent-[#1a1a15]"
                />
                <span>
                  Adjust for the {fmtInt(arms - 1)} comparisons (Bonferroni) — larger groups, but the
                  overall false-positive risk stays at α.
                </span>
              </label>
            )}
          </Setting>
        )}
      </div>

      {spec.cluster && (
        <div className="mt-5 border border-slate-200 bg-slate-50 px-4 py-3">
          <label className="flex cursor-pointer items-start gap-2 text-sm font-medium text-slate-800">
            <input
              type="checkbox"
              checked={clustered}
              onChange={(e) => onChange({ cluster: e.target.checked ? "yes" : "no" })}
              disabled={readOnly}
              className="mt-1 accent-[#1a1a15]"
            />
            <span>
              Participants come in clusters
              <span className="mt-0.5 block text-xs font-normal leading-relaxed text-slate-500">
                Whole clinics, wards, schools or villages are allocated or sampled together. People
                in the same cluster resemble each other, so more are needed.
              </span>
            </span>
          </label>
          {clustered && (
            <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
              <Setting
                label={<label htmlFor={`${id}-clusterSize`}>Participants per cluster</label>}
                help="The average number you will analyze in each cluster."
              >
                {box("clusterSize", undefined, "e.g. 20")}
              </Setting>
              <Setting
                label={<label htmlFor={`${id}-icc`}>Intracluster correlation (ICC)</label>}
                help={
                  <>
                    How alike people in the same cluster are, from 0 to 1. Take it from a published
                    study of the same outcome in similar clusters. Across 1,039 measures in 31
                    primary-care studies the median was 0.01 (interquartile range 0 to 0.03), but the
                    value for one measure varied widely between studies (
                    <a
                      href={doiUrl(ICC_SOURCE.doi)}
                      target="_blank"
                      rel="noreferrer"
                      className="underline decoration-slate-300 underline-offset-2 hover:text-brand-800"
                    >
                      {ICC_SOURCE.label}
                    </a>
                    ).
                  </>
                }
              >
                {box("icc", undefined, "e.g. 0.05")}
              </Setting>
              <Setting
                label={<label htmlFor={`${id}-clusterCv`}>Variation in cluster size</label>}
                help="Coefficient of variation of the cluster sizes: 0 if all clusters are the same size. Unequal clusters need more participants."
              >
                {box("clusterCv")}
              </Setting>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ───────────────────────── result ─────────────────────────

function ResultPanel({
  outcome,
  spec,
  names,
  wording,
  existingData,
  planned,
  onUsePlanned,
}: {
  outcome: CalcOutcome;
  spec: MethodSpec;
  names: GroupNames;
  wording: SampleWording;
  existingData: boolean;
  planned: string;
  onUsePlanned?: (text: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  if (!outcome.ok) {
    const missing = outcome.errors.filter((e) => e.message.startsWith("Enter "));
    const invalid = outcome.errors.filter((e) => !e.message.startsWith("Enter "));
    return (
      <div className="border border-dashed border-slate-300 bg-slate-50 px-5 py-5" aria-live="polite">
        <p className="eyebrow">Result</p>
        {invalid.length > 0 ? (
          <>
            <p className="mt-2 font-medium text-red-800">These numbers cannot be used yet</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-red-700">
              {invalid.map((e) => (
                <li key={e.message}>{e.message}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="mt-2 font-display text-lg text-slate-700">
            Your sample size will appear here.
          </p>
        )}
        {missing.length > 0 && (
          <>
            <p className="mt-3 text-sm font-medium text-slate-700">Still needed:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-slate-600">
              {missing.map((e) => (
                <li key={e.message}>
                  {capitalize(named(e.message.replace(/^Enter /, "").replace(/\.$/, ""), names))}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    );
  }

  const r = outcome;
  const unit = r.unit.split(",")[0];
  const comparison = r.kind === "compare";
  const showGroups = r.groups.length > 1;
  const largest = Math.max(...r.groups.map((g) => g.recruit), 1);
  const text = plannedSampleText(r, existingData);
  const inPlan = planned.trim() === text;

  async function copy() {
    try {
      await navigator.clipboard.writeText(r.statement);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable — the text can still be selected by hand.
    }
  }

  return (
    <div className="border border-brand-700 bg-white shadow-sm" aria-live="polite">
      <div className="border-b border-slate-200 px-5 py-4">
        <p className="eyebrow">Result</p>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className="font-display text-4xl font-semibold leading-none text-slate-900">
            {fmtInt(r.totalRecruit)}
          </span>
          <span className="text-sm text-slate-600">
            {unit} {wording.each}
            {r.clusters ? `, in ${fmtInt(r.clusters)} clusters` : ""}
          </span>
        </p>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
          {r.dropout > 0
            ? `${fmtInt(r.totalAnalysed)} needed in the analysis, plus an allowance for ${fmtPct(r.dropout)} ${lossWords(r.kind, existingData)}.`
            : existingData
              ? "No allowance for unusable records yet — add one under “Study settings” if some records will be incomplete."
              : r.kind === "estimate"
                ? "No allowance for non-response yet — add one under “Study settings” if some people will not take part or give usable data."
                : "No allowance for dropout yet — add one under “Study settings” if some people will not give usable data."}
          {r.events ? ` About ${fmtInt(r.events)} events are required.` : ""}
        </p>
      </div>

      {showGroups && (
        <div className="border-b border-slate-200 px-5 py-4">
          <table className="w-full text-sm">
            <caption className="eyebrow mb-2 text-left">
              {comparison ? "Groups" : "Expected make-up of the sample"}
            </caption>
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  {comparison ? "Group" : "Participants"}
                </th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                  In the analysis
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  {capitalize(wording.each)}
                </th>
                {r.clusters !== undefined && (
                  <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                    Clusters
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {r.groups.map((g) => (
                <tr key={g.label} className="border-b border-slate-100 last:border-0">
                  <th scope="row" className="py-2 pr-3 text-left font-medium text-slate-800">
                    {g.label}
                    <span
                      aria-hidden
                      className="mt-1 block h-1.5 bg-citron-300"
                      style={{ width: `${Math.max(4, (g.recruit / largest) * 100)}%` }}
                    />
                  </th>
                  <td className="py-2 pr-3 text-right font-mono text-slate-600">{fmtInt(g.analysed)}</td>
                  <td className="py-2 text-right font-mono font-semibold text-slate-900">
                    {fmtInt(g.recruit)}
                  </td>
                  {r.clusters !== undefined && (
                    <td className="py-2 pl-3 text-right font-mono text-slate-600">
                      {g.clusters !== undefined ? fmtInt(g.clusters) : "—"}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {r.warnings.length > 0 && (
        <div className="border-b border-amber-200 bg-amber-50 px-5 py-3">
          <p className="eyebrow text-amber-800">Check before you rely on this</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed text-amber-900">
            {r.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="border-b border-slate-200 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="eyebrow">Wording for your protocol</p>
          <button type="button" onClick={copy} className="btn btn-secondary btn-xs">
            {copied ? "Copied ✓" : "Copy"}
          </button>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-slate-700">{r.statement}</p>
        {onUsePlanned && (
          <div className="mt-3">
            {inPlan ? (
              <span className="chip border-emerald-300 bg-emerald-50 text-emerald-700">
                ✓ Entered as your final target sample size
              </span>
            ) : (
              <button type="button" onClick={() => onUsePlanned(text)} className="btn btn-primary btn-xs">
                {planned.trim() ? "Replace my final target sample size with this" : "Use this as my final target sample size"}
              </button>
            )}
          </div>
        )}
      </div>

      {r.derived.length > 0 && (
        <div className="border-b border-slate-200 px-5 py-4">
          <p className="eyebrow">Behind the number</p>
          <dl className="mt-2 space-y-1.5 text-sm">
            {r.derived.map((d) => (
              <div key={d.label} className="flex items-baseline justify-between gap-x-4">
                <dt className="min-w-0 text-slate-600">
                  {d.label}
                  {d.hint && <span className="text-xs text-slate-400"> — {d.hint}</span>}
                </dt>
                <dd className="shrink-0 text-right font-mono text-slate-900">{d.value}</dd>
              </div>
            ))}
          </dl>
          {spec.test && (
            <p className="mt-2 text-xs text-slate-500">Matching analysis: {r.test || spec.test}.</p>
          )}
        </div>
      )}

      {r.sensitivity && (
        <div className="px-5 py-4">
          <table className="w-full text-sm">
            <caption className="eyebrow mb-2 text-left">{r.sensitivity.caption}</caption>
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th scope="col" className="py-1.5 pr-3 text-left font-medium">
                  {r.kind === "compare"
                    ? "If the truth is"
                    : r.kind === "model"
                      ? "Candidate predictors"
                      : "Margin of error"}
                </th>
                {r.sensitivity.columns.map((col) => (
                  <th key={col} scope="col" className="py-1.5 pl-3 text-right font-medium">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.sensitivity.rows.map((row) => (
                <tr
                  key={row.label}
                  className={`border-b border-slate-100 last:border-0 ${row.current ? "bg-citron-50" : ""}`}
                >
                  <th scope="row" className="py-1.5 pr-3 text-left font-normal text-slate-700">
                    {row.label}
                    {row.current && <span className="ml-1 text-xs text-slate-400">(your plan)</span>}
                  </th>
                  {row.cells.map((cell, i) => (
                    <td key={i} className="py-1.5 pl-3 text-right font-mono text-slate-800">
                      {cell === null ? "—" : fmtInt(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs leading-relaxed text-slate-500">
            {r.kind === "compare"
              ? "A smaller true effect needs a much larger study. If you are unsure of an assumption, plan for the cautious row."
              : r.kind === "model"
                ? "Every candidate predictor parameter counts, whether or not it stays in the final model."
                : "Halving the margin of error needs about four times the sample."}
          </p>
        </div>
      )}
    </div>
  );
}

// ───────────────────────── feasibility ─────────────────────────

const MODES: { value: FeasibilityMode; label: string }[] = [
  { value: "recruit", label: "Recruiting participants" },
  { value: "records", label: "Using existing records" },
];

function FeasibilityPanel({
  feasibility,
  calc,
  outcome,
  ctx,
  undecided,
  readOnly,
  onChange,
}: {
  feasibility: FeasibilityState;
  calc: CalcState;
  outcome: CalcOutcome;
  ctx: CalcContext;
  /** No calculation has been chosen yet, and none could be suggested. */
  undecided: boolean;
  readOnly: boolean;
  onChange: (f: FeasibilityState) => void;
}) {
  const id = useId();
  const v = { ...FEASIBILITY_DEFAULTS, ...feasibility.values } as Record<string, string>;
  const cases = calc.method === "caseControl" || ctx.unit === "cases";
  const clustered = calc.common.cluster === "yes" && methodSpec(calc.method).cluster;
  const who = cases ? "cases" : "people";
  // What a record stands for: a person, a case, or (ecological studies) a region.
  const records = cases ? "cases" : (ctx.unit ?? "records");
  const set = (key: string, value: string) =>
    onChange({ ...feasibility, values: { ...feasibility.values, [key]: value } });

  const result: FeasibilityOutcome | null = useMemo(
    () => (outcome.ok ? assessFeasibility(feasibility, calc, outcome, ctx) : null),
    [feasibility, calc, outcome, ctx],
  );
  const reach = useMemo(
    () => (outcome.ok ? null : estimateReach(feasibility, calc, ctx)),
    [feasibility, calc, outcome, ctx],
  );
  // With a calculation, records that cannot be used are allowed for there.
  const ownAllowance = calc.method === "none";
  const noTarget = calc.method === "none" && !undecided;

  const input = (key: string, label: string, help: string, unit?: string, placeholder?: string) => (
    <div>
      <label htmlFor={`${id}-${key}`} className="field-label">
        {label}
      </label>
      <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{help}</p>
      <div className="mt-1.5">
        <NumberBox
          id={`${id}-${key}`}
          value={v[key] ?? ""}
          onChange={(x) => set(key, x)}
          disabled={readOnly}
          unit={unit}
          placeholder={FEASIBILITY_DEFAULTS[key] || placeholder}
        />
      </div>
    </div>
  );

  return (
    <div className="mt-5 grid gap-8 lg:grid-cols-2">
      <div>
        <div className="field-label">How will you get your sample?</div>
        <div className="mt-1.5">
          <Choice
            label="How the sample is obtained"
            options={MODES}
            value={feasibility.mode}
            disabled={readOnly}
            onChange={(m) => onChange({ ...feasibility, mode: m as FeasibilityMode })}
          />
        </div>

        <div className="mt-4 space-y-4">
          {feasibility.mode === "recruit" ? (
            <>
              {input(
                "sites",
                "Recruiting sites",
                clustered
                  ? "The clusters (practices, wards, schools) that will recruit, if each recruits at about the same rate."
                  : "Clinics, hospitals or other places that will recruit at about the same rate.",
                undefined,
                "e.g. 1",
              )}
              {input(
                "perSiteMonth",
                `Eligible ${who} seen per site each month`,
                `${capitalize(who)} who would meet your inclusion and exclusion criteria. Count them from clinic lists, an audit or a registry rather than guessing.`,
                "per month",
                "e.g. 20",
              )}
              {input(
                "takePart",
                "Of those, how many will take part",
                "Not everyone eligible is approached, and not everyone approached agrees. Use the figure from a similar study in your setting if you can.",
                "%",
                "e.g. 50",
              )}
              {input(
                "months",
                "Time available for recruitment",
                "The recruitment period only — not follow-up, analysis or writing up.",
                "months",
                "e.g. 12",
              )}
            </>
          ) : (
            <>
              {input(
                "records",
                `${capitalize(records)} available`,
                cases
                  ? "Cases in the data source that meet your eligibility criteria, over the years you will use."
                  : ctx.unit
                    ? `The ${ctx.unit} for which the data exist, over the years you will use.`
                    : "People in the dataset, registry or notes who meet your eligibility criteria, over the years you will use.",
                undefined,
                "e.g. 1200",
              )}
              {ownAllowance ? (
                input(
                  "usable",
                  "With usable data",
                  "The share with the exposure, the outcome and the main covariates actually recorded.",
                  "%",
                )
              ) : (
                <p className="border-l-2 border-slate-300 pl-3 text-xs leading-relaxed text-slate-600">
                  {outcome.ok
                    ? outcome.dropout > 0
                      ? `The number needed already allows for ${fmtPct(outcome.dropout)} of ${records} having missing or unusable data.`
                      : `The number needed makes no allowance yet for ${records} with missing or unusable data.`
                    : `Some ${records} will have missing or unusable data.`}{" "}
                  Set that allowance under “Study settings” above.
                </p>
              )}
            </>
          )}
        </div>
      </div>

      <div aria-live="polite">
        {result ? (
          result.ok ? (
            <FeasibilityVerdict result={result} fromRecords={feasibility.mode === "records"} />
          ) : (
            <FeasibilityPending missing={result.missing.length} errors={result.errors} target />
          )
        ) : reach && reach.ok ? (
          <div className="border border-slate-300 bg-white px-5 py-4">
            <p className="eyebrow">What you can expect</p>
            <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="font-display text-4xl font-semibold leading-none text-slate-900">
                {fmtInt(reach.achievable)}
              </span>
              <span className="text-sm text-slate-600">
                {feasibility.mode === "records"
                  ? ownAllowance
                    ? `usable ${records}`
                    : `${records} available`
                  : `${cases ? "cases" : "participants"} in the time available`}
              </span>
            </p>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{reach.workings}</p>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              {noTarget
                ? "There is no calculated target for this design. Check this against the sample you plan to describe below."
                : undecided
                  ? "Choose a calculation above to see whether this is enough."
                  : "Complete the calculation above to see whether this is enough."}
            </p>
          </div>
        ) : (
          <FeasibilityPending
            missing={reach && !reach.ok ? reach.missing.length : 0}
            errors={reach && !reach.ok ? reach.errors : []}
            target={!noTarget}
          />
        )}
      </div>
    </div>
  );
}

function FeasibilityPending({
  missing,
  errors,
  target,
}: {
  missing: number;
  errors: string[];
  target: boolean;
}) {
  return (
    <div className="border border-dashed border-slate-300 bg-slate-50 px-5 py-5">
      <p className="eyebrow">Feasibility</p>
      {errors.length > 0 ? (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-red-700">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 font-display text-lg text-slate-700">
          {target
            ? "Whether the target is within reach will appear here."
            : "The number you can expect to reach will appear here."}
        </p>
      )}
      {missing > 0 && (
        <p className="mt-2 text-sm text-slate-600">
          Fill in the {missing === 1 ? "remaining box" : `${missing} remaining boxes`} on the left.
        </p>
      )}
    </div>
  );
}

function FeasibilityVerdict({
  result,
  fromRecords,
}: {
  result: Extract<FeasibilityOutcome, { ok: true }>;
  fromRecords: boolean;
}) {
  const look = VERDICTS[result.verdict];
  const scale = Math.max(result.required, result.achievable, 1);
  const b = RECRUITMENT_BENCHMARK;
  return (
    <div className={`border ${look.box}`}>
      <div className="px-5 py-4">
        <p className={`eyebrow ${look.text}`}>{look.label}</p>
        <p className={`mt-1 font-medium leading-snug ${look.text}`}>{result.headline}</p>

        <dl className="mt-4 space-y-2 text-sm">
          <div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-slate-600">Needed</dt>
              <dd className="font-mono text-slate-900">
                {fmtInt(result.required)} {result.basis}
              </dd>
            </div>
            <span
              aria-hidden
              className="mt-1 block h-2.5 bg-slate-400"
              style={{ width: `${Math.max(2, (result.required / scale) * 100)}%` }}
            />
          </div>
          <div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-slate-600">{fromRecords ? "Available" : "Expected"}</dt>
              <dd className="font-mono text-slate-900">
                {fmtInt(result.achievable)} {result.basis}{" "}
                <span className="text-slate-500">({fmtPct(Math.min(result.ratio, 9.99), 0)})</span>
              </dd>
            </div>
            <span
              aria-hidden
              className={`mt-1 block h-2.5 ${look.bar}`}
              style={{ width: `${Math.max(2, (result.achievable / scale) * 100)}%` }}
            />
          </div>
        </dl>
        <p className="mt-3 text-xs leading-relaxed text-slate-600">{result.workings}</p>
      </div>

      {result.consequences.length > 0 && (
        <div className="border-t border-black/10 px-5 py-3">
          <p className="eyebrow text-slate-700">What this means</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed text-slate-800">
            {result.consequences.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}

      {result.options.length > 0 && (
        <div className="border-t border-black/10 px-5 py-3">
          <p className="eyebrow text-slate-700">Ways to close the gap</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed text-slate-800">
            {result.options.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </div>
      )}

      {result.benchmark && (
        <div className="border-t border-black/10 px-5 py-3">
          <p className="eyebrow text-slate-700">Reality check</p>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-700">{result.benchmark}</p>
          <p className="mt-1 text-xs text-slate-500">
            Source:{" "}
            <a
              href={doiUrl(b.doi)}
              target="_blank"
              rel="noreferrer"
              className="underline decoration-slate-300 underline-offset-2 hover:text-brand-800"
            >
              {b.citation}
            </a>
          </p>
        </div>
      )}
    </div>
  );
}
