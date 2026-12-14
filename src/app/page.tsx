import Link from "next/link";
import { settleStaleJobs } from "@/lib/planStore";
import { STEPS, asPlanData, isStepSkipped, planProgress, stepProgress } from "@/lib/steps";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import PlanCard from "@/components/PlanCard";
import Emblem from "@/components/journey/Emblem";
import type { RouteStop } from "@/components/journey/MiniRoute";
import { STAGES, stageOf } from "@/components/journey/stages";

export const dynamic = "force-dynamic";

const COUNT_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const sectionCount = COUNT_WORDS[STEPS.length] ?? String(STEPS.length);
const SectionCount = sectionCount.charAt(0).toUpperCase() + sectionCount.slice(1);

export default async function Home() {
  const session = await auth();
  const user = session!.user; // middleware guarantees sign-in

  let rows: { id: string; title: string; updatedAt: Date; data: unknown }[] = [];
  try {
    rows = await prisma.plan.findMany({
      where: { userId: user.id },
      orderBy: { updatedAt: "desc" },
      select: { id: true, title: true, updatedAt: true, data: true },
    });
  } catch {
    // Database not configured — show an empty list.
  }

  const plans = rows.map((p) => {
    // A review left running by a server restart is listed as failed, not as
    // "Reviewing" for ever.
    const d = settleStaleJobs(asPlanData(p.data), p.updatedAt);
    return {
      id: p.id,
      title: p.title,
      updatedAt: p.updatedAt.toISOString(),
      finalizeStatus: d.finalizeStatus ?? (d.summary ? "done" : undefined),
      hasProtocol: !!d.protocol,
      // How far the plan has travelled, section by section.
      route: STEPS.map((step): RouteStop => {
        if (isStepSkipped(d, step.id)) return { id: step.id, state: "skipped" };
        const { filled, total } = stepProgress(d, step);
        return { id: step.id, state: filled === 0 ? "empty" : filled < total ? "started" : "done" };
      }),
      answered: (({ filled, total }) => ({ filled, total }))(planProgress(d)),
    };
  });

  return (
    <div>
      {/* Masthead */}
      <section className="mb-12 border-b-2 border-brand-700 pb-8">
        <p className="eyebrow">
          {user.blocked ? "Read-only account" : "Plan · Review · Protocol"}
        </p>
        <h1 className="mt-2 max-w-3xl font-display text-4xl font-semibold leading-[1.1] tracking-tight text-slate-900 sm:text-5xl">
          Design a study that
          <span className="mark"> holds up</span>
          <br className="hidden sm:block" /> before you collect a single
          data point.
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-600">
          {user.blocked
            ? "Your account can view the plans you already created, but cannot create or edit new ones."
            : `${SectionCount} sections, from the research question to the statistical analysis plan, with a sample-size calculation and a feasibility check that follow your study design. Answer what you want, remove what you don't, and have the AI draft anything you're stuck on — then get a review that corrects your choices and a full protocol you can hand to a supervisor.`}
        </p>
        {!user.blocked && (
          <div className="mt-6 flex flex-wrap items-center gap-4">
            <Link href="/plan" className="btn btn-primary">
              Start a new plan
            </Link>
            <Link href="/plan#from-paper" className="btn btn-secondary">
              Start from a paper (PDF)
            </Link>
            <span className="font-mono text-[11px] uppercase tracking-label text-slate-500">
              {plans.length > 0
                ? `${plans.length} plan${plans.length === 1 ? "" : "s"} in progress`
                : "Takes about 15 minutes"}
            </span>
          </div>
        )}
      </section>

      {/* Plans */}
      <section className="mb-14">
        <h2 className="eyebrow mb-4">My plans</h2>
        {plans.length === 0 ? (
          <div className="border border-dashed border-slate-300 bg-white p-10 text-center">
            <p className="font-display text-lg text-slate-700">
              Nothing here yet.
            </p>
            {!user.blocked && (
              <Link
                href="/plan"
                className="mt-3 inline-block font-mono text-[11px] uppercase tracking-label text-slate-600 underline decoration-citron-400 decoration-2 underline-offset-4 hover:text-slate-900"
              >
                Create your first plan →
              </Link>
            )}
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {plans.map((p) => (
              <li key={p.id}>
                <PlanCard plan={p} canDelete={!user.blocked} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* The route through the wizard */}
      <section id="how">
        <h2 className="eyebrow mb-5">The route · {sectionCount} sections, then the protocol</h2>
        <ol>
          {STEPS.map((step, i) => {
            const stage = stageOf(step.id);
            return (
              <li
                key={step.id}
                className={`${stage.theme} relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4 gap-y-1.5 pb-7 sm:grid-cols-[2.5rem_15rem_minmax(0,1fr)] sm:gap-x-5`}
              >
                {/* The road to the next stop. */}
                <span
                  aria-hidden
                  className="absolute bottom-0 left-[19px] top-10 border-l-2 border-dotted border-slate-300"
                />
                <span aria-hidden className="relative grid h-10 w-10 place-items-center bg-step-ink text-white">
                  <Emblem id={stage.id} className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p className="font-mono text-[10px] uppercase tracking-label text-step-deep">
                    {String(i + 1).padStart(2, "0")} <span aria-hidden>·</span> {stage.tagline}
                  </p>
                  <h3 className="mt-0.5 font-display text-lg font-semibold leading-snug text-slate-900">
                    {step.title}
                  </h3>
                </div>
                <p className="col-start-2 text-sm leading-relaxed text-slate-600 sm:col-start-3">{step.blurb}</p>
              </li>
            );
          })}
          <li className="relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4 gap-y-1.5 sm:grid-cols-[2.5rem_15rem_minmax(0,1fr)] sm:gap-x-5">
            <span aria-hidden className="relative grid h-10 w-10 place-items-center bg-brand-700 text-citron-300">
              <Emblem id="review" className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="font-mono text-[10px] uppercase tracking-label text-slate-600">
                Fin <span aria-hidden>·</span> {STAGES.review.tagline}
              </p>
              <h3 className="mt-0.5 font-display text-lg font-semibold leading-snug text-slate-900">
                <span className="mark">Review, then protocol</span>
              </h3>
            </div>
            <p className="col-start-2 text-sm leading-relaxed text-slate-600 sm:col-start-3">
              The AI reviews every choice against a checklist for your study
              design, corrects what doesn&apos;t hold together, and returns a
              finalized study. From there, generate the full protocol, laid out
              the way the reporting guideline for that design expects — a
              trial, a cohort or case-control study, a diagnostic accuracy
              study, a prediction model, a systematic review or a qualitative
              study each get their own sections — ending with what&apos;s still
              outstanding.
            </p>
          </li>
        </ol>
      </section>
    </div>
  );
}
