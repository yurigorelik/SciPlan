"use client";

// Stage 4 — who takes part, as a funnel. People enter at the top from the
// setting, pass the eligibility criteria, are selected and consent, and what
// is left at the bottom is the study's sample. The approvals the study needs
// are stamped underneath.

import type { ReactNode } from "react";
import { beforeBracket, clip, count, firstLine, listItems, sampleSummary, type PlanReader } from "@/lib/journey";
import { fmtInt } from "@/lib/stats";
import { Blank, FieldLink, Part } from "../Sketch";

interface Layer {
  id: string;
  title: string;
  /** The question this layer leads to; none for the last layer. */
  field?: string;
  body: ReactNode;
  filled: boolean;
}

// The funnel darkens as it narrows. Text stays dark on the light layers and
// turns white on the two darkest, which are dark enough to carry it.
const TONES = [
  "bg-step-wash text-slate-900",
  "bg-step-soft text-slate-900",
  "bg-step-ink/25 text-slate-900",
  "bg-step-ink/40 text-slate-900",
  "bg-step-ink text-white",
  "bg-step-deep text-white",
];

/** How far each side has closed in by the bottom of the funnel, in percent. */
const TAPER = 20;

export default function ParticipantsSketch({
  plan,
  onGoToStage,
}: {
  plan: PlanReader;
  onGoToStage: (stepId: string) => void;
}) {
  const asked = (key: string) => plan.asked("participants", key);
  const text = (key: string) => plan.text("participants", key);
  const layers: Layer[] = [];

  if (asked("setting") || asked("centres") || asked("country")) {
    const settings = plan.list("participants", "setting");
    const where = [
      settings.slice(0, 2).join(", ") + (settings.length > 2 ? ` +${settings.length - 2} more` : ""),
      text("centres") && text("centres") !== "Not applicable" ? text("centres") : "",
      text("country"),
    ].filter(Boolean);
    layers.push({
      id: "source",
      title: "Where they come from",
      field: asked("setting") ? "setting" : asked("centres") ? "centres" : "country",
      body: where.length ? clip(where.join(" · "), 96) : <Blank inherit>Setting not chosen yet</Blank>,
      filled: where.length > 0,
    });
  }

  if (asked("inclusion") || asked("exclusion")) {
    const inc = listItems(text("inclusion")).length;
    const exc = listItems(text("exclusion")).length;
    layers.push({
      id: "eligible",
      title: plan.ctx.family === "review" ? "Which studies are eligible" : "Who is eligible",
      field: asked("inclusion") ? "inclusion" : "exclusion",
      body:
        inc || exc ? (
          <>
            <span className="whitespace-nowrap">
              {inc ? (
                <>
                  <Sign>+</Sign> {count(inc, "inclusion criterion", "inclusion criteria")}
                </>
              ) : (
                "no inclusion criteria yet"
              )}
            </span>
            <span className="mx-1.5" aria-hidden>
              ·
            </span>
            <span className="whitespace-nowrap">
              {exc ? (
                <>
                  <Sign>−</Sign> {count(exc, "exclusion criterion", "exclusion criteria")}
                </>
              ) : (
                "no exclusion criteria yet"
              )}
            </span>
          </>
        ) : (
          <Blank inherit>Criteria not written yet</Blank>
        ),
      filled: inc + exc > 0,
    });
  }

  if (asked("controlDefinition")) {
    const controls = text("controlDefinition");
    layers.push({
      id: "controls",
      title: "Who the controls are",
      field: "controlDefinition",
      body: controls ? clip(controls, 80) : <Blank inherit>Controls not defined yet</Blank>,
      filled: !!controls,
    });
  }

  if (asked("sampling") || asked("recruitment")) {
    const how = [
      beforeBracket(text("sampling")),
      text("recruitment") ? "approach described" : "",
    ].filter(Boolean);
    layers.push({
      id: "selected",
      title: "How they are selected",
      field: asked("sampling") ? "sampling" : "recruitment",
      body: how.length ? how.join(" · ") : <Blank inherit>Selection not decided yet</Blank>,
      filled: how.length > 0,
    });
  }

  if (asked("consent")) {
    const consent = beforeBracket(text("consent"));
    layers.push({
      id: "consent",
      title: "Consent",
      field: "consent",
      body: consent || <Blank inherit>Not decided yet</Blank>,
      filled: !!consent,
    });
  }

  // The last layer is the sample itself: the number comes from stage 6.
  const sample = sampleSummary(plan.data);
  const target = firstLine(plan.text("sampleSize", "targetN"));
  const skipped = (plan.data.skippedSteps ?? []).includes("sampleSize");
  const calculated =
    !skipped && !sample.untouched && sample.outcome?.ok
      ? `${fmtInt(sample.outcome.totalRecruit)} ${sample.outcome.unit.split(",")[0]}`
      : "";
  // A review takes in studies, not people, and as many as meet its criteria.
  const review = plan.ctx.family === "review";
  layers.push({
    id: "sample",
    title: review ? "In the review" : "In the study",
    body: target
      ? clip(target, 70)
      : calculated || (review ? "Every study that meets the criteria" : "Number set at stop 6, Sample size"),
    filled: !!(target || calculated),
  });

  const n = layers.length;
  const step = TAPER / n;
  const ethics = text("ethics");
  const registration = text("registration");

  return (
    <div className="px-4 py-4">
      <ol className="space-y-0.5">
        {layers.map((layer, i) => {
          const top = i * step;
          const bottom = (i + 1) * step;
          const tone = TONES[n > 1 ? Math.round((i * (TONES.length - 1)) / (n - 1)) : 0];
          const inner = (
            <span
              className={`block py-2.5 text-center ${tone}`}
              style={{
                clipPath: `polygon(${top}% 0, ${100 - top}% 0, ${100 - bottom}% 100%, ${bottom}% 100%)`,
                paddingLeft: `calc(${bottom}% + 10px)`,
                paddingRight: `calc(${bottom}% + 10px)`,
              }}
            >
              <span className="block font-mono text-[10px] uppercase tracking-label opacity-80">
                {layer.title}
              </span>
              <span className="mt-0.5 block text-[13px] leading-snug [overflow-wrap:anywhere]">
                {layer.body}
              </span>
            </span>
          );
          return (
            <li key={layer.id}>
              {layer.field ? (
                <FieldLink field={layer.field} className="block w-full hover:brightness-95">
                  {inner}
                </FieldLink>
              ) : (
                <button
                  type="button"
                  onClick={() => onGoToStage("sampleSize")}
                  title="Go to Sample size"
                  className="block w-full hover:brightness-110 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                >
                  {inner}
                </button>
              )}
            </li>
          );
        })}
      </ol>

      {(asked("ethics") || asked("registration")) && (
        <div className="mt-5 border-t border-dashed border-step-mid pt-4">
          <Part>Approvals</Part>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-3 pl-1">
            {asked("ethics") && (
              <Stamp
                field="ethics"
                tilt="-rotate-2"
                done={ethics === "Approved" || ethics.startsWith("Confirmed as exempt")}
              >
                {ethics === "Approved"
                  ? "Ethics · approved"
                  : ethics.startsWith("Confirmed as exempt")
                    ? "Ethics · exempt"
                    : ethics.startsWith("Submitted")
                      ? "Ethics · submitted"
                      : ethics === "Not yet submitted"
                        ? "Ethics · not yet submitted"
                        : ethics === "Not sure"
                          ? "Ethics · not sure"
                          : "Ethics approval?"}
              </Stamp>
            )}
            {asked("registration") && (
              <Stamp
                field="registration"
                tilt="rotate-1"
                done={!!registration && !registration.startsWith("Planned") && registration !== "Not planned"}
              >
                {!registration
                  ? "Registration?"
                  : registration.startsWith("Planned")
                    ? "Registration · planned"
                    : registration === "Not planned"
                      ? "Registration · not planned"
                      : `Registry · ${beforeBracket(registration)}`}
              </Stamp>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Sign({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden className="font-mono font-semibold">
      {children}
    </span>
  );
}

/** A rubber stamp: inked once the approval is in hand, an outline until then. */
function Stamp({
  field,
  done,
  tilt,
  children,
}: {
  field: string;
  done: boolean;
  tilt: string;
  children: ReactNode;
}) {
  return (
    <FieldLink
      field={field}
      className={`${tilt} px-2.5 py-1.5 font-mono text-[10px] uppercase leading-none tracking-label ${
        done
          ? "border-[3px] border-double border-step-ink text-step-deep"
          : "border border-dashed border-slate-400 text-slate-600 hover:border-step-ink hover:text-step-deep"
      }`}
    >
      {children}
    </FieldLink>
  );
}
