"use client";

// Stage 5 — the variables, as a map. What is compared points to what is
// measured; the confounders stand to one side with an arrow into each, because
// that is what makes them confounders. Designs without that shape (a test
// against a reference standard, interview topics) are drawn as what they are.

import type { ReactNode } from "react";
import { clip, listItems, type PlanReader } from "@/lib/journey";
import { Blank, FieldLink, Part } from "../Sketch";

export default function VariablesSketch({ plan }: { plan: PlanReader }) {
  const asked = (key: string) => plan.asked("definitions", key);
  const text = (key: string) => plan.text("definitions", key);
  const label = (key: string) => plan.label("definitions", key);

  const hasFrom = asked("exposureName");
  const hasTo = asked("primaryOutcomeName");
  const hasSide = asked("confounders");
  const confounders = plan.list("definitions", "confounders").filter((c) => c !== "None anticipated");
  const noneExpected = plan.list("definitions", "confounders").includes("None anticipated");
  const diagnostic = plan.ctx.family === "diagnostic";
  // What the study asks of the pair, in the words of its design.
  const family = plan.ctx.family;
  const link = diagnostic
    ? "detects?"
    : family === "prediction"
      ? "predict?"
      : family === "reliability"
        ? "how consistent?"
        : family === "pilot"
          ? "feasible?"
          : plan.ctx.design?.interventional
            ? "changes?"
            : "related to?";

  const from = hasFrom && (
    <Node
      field="exposureName"
      role={label("exposureName")}
      name={text("exposureName")}
      facts={[
        asked("exposureType") && text("exposureType"),
        asked("exposureMeasurement") && text("exposureMeasurement"),
        asked("interventionDetails") && text("interventionDetails") && "details written",
      ]}
    />
  );
  const to = hasTo && (
    <Node
      field="primaryOutcomeName"
      role={label("primaryOutcomeName").replace(/ name$/i, "")}
      name={text("primaryOutcomeName")}
      facts={[
        asked("primaryOutcomeType") && text("primaryOutcomeType"),
        asked("measurement") && text("measurement"),
        asked("outcomeTiming") && text("outcomeTiming") && clip(text("outcomeTiming"), 40),
      ]}
      strong
    />
  );
  const topics = listItems(text("topics"));
  const secondary = listItems(text("otherVariables"));

  return (
    <div className="space-y-5 px-4 py-4">
      {(hasFrom || hasTo) && (
        <div
          className={
            hasSide
              ? "grid grid-cols-[minmax(0,1fr)_1.25rem_minmax(0,7.25rem)]"
              : "grid grid-cols-[minmax(0,1fr)]"
          }
        >
          {/* Left: what is compared, then what is measured. */}
          {from && <div className="col-start-1 row-start-1">{from}</div>}
          {from && to && (
            <div className="col-start-1 row-start-2 flex flex-col items-center py-1" aria-hidden>
              <span className="h-4 border-l-2 border-step-deep" />
              <span className="font-display text-xs italic leading-none text-step-deep">
                {link}
              </span>
              <span className="h-3 border-l-2 border-step-deep" />
              <ArrowHead className="-mt-1 rotate-90" />
            </div>
          )}
          {to && <div className={`col-start-1 ${from ? "row-start-3" : "row-start-1"}`}>{to}</div>}

          {/* Right: the confounders, with an arrow into each box. */}
          {hasSide && (
            <>
              {from && <Elbow className="col-start-2 row-start-1" part="top" />}
              {from && to && <Elbow className="col-start-2 row-start-2" part="middle" />}
              {to && <Elbow className={`col-start-2 ${from ? "row-start-3" : "row-start-1"}`} part={from ? "bottom" : "only"} />}
              <FieldLink
                field="confounders"
                label={`${label("confounders")}: ${
                  confounders.length ? confounders.join(", ") : noneExpected ? "none anticipated" : "not chosen yet"
                }. Go to this question.`}
                className={`col-start-3 row-start-1 self-center border px-2 py-2 hover:bg-step-wash ${
                  from && to ? "row-span-3" : ""
                } ${confounders.length ? "border-step-ink" : "border-dashed border-step-mid"}`}
              >
                <span className="block font-mono text-[9px] uppercase leading-tight tracking-label text-slate-500">
                  {plan.ctx.design?.randomized ? "Baseline factors" : "Confounders"}
                </span>
                {confounders.length ? (
                  <span className="mt-1.5 block space-y-1">
                    {confounders.slice(0, 6).map((c) => (
                      <span key={c} className="block text-xs leading-tight text-slate-800">
                        {clip(c.replace(/\s*\(.*$/, ""), 26)}
                      </span>
                    ))}
                    {confounders.length > 6 && (
                      <span className="block text-xs text-slate-600">+{confounders.length - 6} more</span>
                    )}
                  </span>
                ) : (
                  <span className="mt-1.5 block text-xs leading-tight">
                    <Blank>{noneExpected ? "None anticipated" : "None chosen yet"}</Blank>
                  </span>
                )}
              </FieldLink>
            </>
          )}
        </div>
      )}

      {diagnostic && (asked("referenceStandard") || asked("threshold")) && (
        <dl className="space-y-2 border-t border-dashed border-step-mid pt-4">
          {asked("referenceStandard") && (
            <Fact field="referenceStandard" term="Judged against">
              {text("referenceStandard") || <Blank>Reference standard not named yet</Blank>}
            </Fact>
          )}
          {asked("threshold") && (
            <Fact field="threshold" term="Positive when">
              {text("threshold") || <Blank>Threshold not set yet</Blank>}
            </Fact>
          )}
        </dl>
      )}

      {asked("topics") && (
        <div className={hasFrom || hasTo ? "border-t border-dashed border-step-mid pt-4" : ""}>
          <Part>Topics to explore{topics.length > 0 && ` · ${topics.length}`}</Part>
          <FieldLink field="topics" className="mt-2 block w-full rounded-sm hover:bg-step-wash">
            {topics.length ? (
              <span className="flex flex-wrap gap-1.5">
                {topics.slice(0, 8).map((t, i) => (
                  <span
                    key={i}
                    className="rounded-full border border-step-mid bg-step-wash px-2.5 py-1 text-xs leading-tight text-slate-800"
                  >
                    {clip(t, 44)}
                  </span>
                ))}
                {topics.length > 8 && (
                  <span className="self-center text-xs text-slate-600">+{topics.length - 8} more</span>
                )}
              </span>
            ) : (
              <span className="block border border-dashed border-step-mid px-3 py-2.5 text-xs">
                <Blank>No topics listed yet — one per line.</Blank>
              </span>
            )}
          </FieldLink>
        </div>
      )}

      {(asked("otherVariables") || asked("harms")) && (
        <dl className="space-y-2 border-t border-dashed border-step-mid pt-4">
          {asked("otherVariables") && (
            <Fact field="otherVariables" term="Also measured">
              {secondary.length ? (
                clip(secondary.join("; "), 120)
              ) : (
                <Blank>No secondary outcomes listed</Blank>
              )}
            </Fact>
          )}
          {asked("harms") && (
            <Fact field="harms" term="Harms watched for">
              {text("harms") ? clip(text("harms"), 120) : <Blank>Not described yet</Blank>}
            </Fact>
          )}
        </dl>
      )}
    </div>
  );
}

/** One variable on the map: its role, its name, and how it is recorded. */
function Node({
  field,
  role,
  name,
  facts,
  strong = false,
}: {
  field: string;
  role: string;
  name: string;
  facts: (string | false)[];
  strong?: boolean;
}) {
  const shown = facts.filter((f): f is string => !!f);
  return (
    <FieldLink
      field={field}
      label={`${role}: ${name || "not named yet"}. Go to this question.`}
      className={`block w-full border-2 px-3 py-2.5 hover:brightness-95 ${
        name
          ? strong
            ? "border-step-deep bg-step-soft"
            : "border-step-ink bg-step-wash"
          : "border-dashed border-step-mid bg-white"
      }`}
    >
      <span className="block font-mono text-[9px] uppercase leading-tight tracking-label text-slate-600">
        {role}
      </span>
      <span className="mt-1 block text-sm font-medium leading-snug text-slate-900 [overflow-wrap:anywhere]">
        {name || <Blank>Not named yet</Blank>}
      </span>
      {shown.length > 0 && (
        <span className="mt-1.5 flex flex-wrap gap-1">
          {shown.map((f) => (
            <span
              key={f}
              className="border border-step-mid bg-white px-1.5 py-0.5 text-[11px] leading-tight text-slate-700"
            >
              {f}
            </span>
          ))}
        </span>
      )}
    </FieldLink>
  );
}

/** The line from the confounders into one of the two boxes. */
function Elbow({ part, className }: { part: "top" | "middle" | "bottom" | "only"; className: string }) {
  return (
    <div aria-hidden className={`relative ${className}`}>
      {/* Along to the box, with the arrow head at the box's edge. */}
      {part !== "middle" && (
        <>
          <span className="absolute left-1 right-0 top-1/2 border-t-2 border-dashed border-step-ink" />
          <ArrowHead className="absolute left-0 top-1/2 -translate-y-1/2 rotate-180" />
        </>
      )}
      {/* The upright that joins the two arrows. */}
      {part !== "only" && (
        <span
          className={`absolute right-0 border-l-2 border-dashed border-step-ink ${
            part === "top" ? "bottom-0 top-1/2" : part === "bottom" ? "bottom-1/2 top-0" : "inset-y-0"
          }`}
        />
      )}
    </div>
  );
}

function ArrowHead({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 8 10" className={`h-2.5 w-2 text-step-deep ${className}`} aria-hidden>
      <path d="M0 0l8 5-8 5z" fill="currentColor" />
    </svg>
  );
}

function Fact({ field, term, children }: { field: string; term: string; children: ReactNode }) {
  return (
    <div>
      <dt className="font-mono text-[10px] uppercase tracking-label text-slate-500">{term}</dt>
      <dd className="mt-0.5 text-sm leading-snug text-slate-800 [overflow-wrap:anywhere]">
        <FieldLink field={field} className="block w-full rounded-sm hover:bg-step-wash">
          {children}
        </FieldLink>
      </dd>
    </div>
  );
}
