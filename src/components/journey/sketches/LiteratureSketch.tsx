"use client";

// Stage 2 — the evidence, as a shelf. Each database searched is a book on the
// shelf, the key papers are index cards under it, and the gap the study
// addresses is the space left between the books.

import { clip, count, references, wordCount, type PlanReader } from "@/lib/journey";
import { Blank, FieldLink, Part } from "../Sketch";

/** Names short enough for the spine of a book. */
const SPINE: Record<string, string> = {
  "PubMed / MEDLINE": "PubMed",
  "Cochrane Library": "Cochrane",
  "ClinicalTrials.gov / trial registries": "Trial registries",
  "Preprint servers (bioRxiv/medRxiv)": "Preprints",
};

// Books differ in binding, but stay within the stage's one colour.
const BINDINGS = [
  "bg-step-ink text-white",
  "bg-step-soft text-step-deep",
  "bg-step-deep text-white",
  "border border-step-ink bg-white text-step-deep",
];

const KINDS = { doi: "DOI", pubmed: "PMID", link: "Web", note: "Note" } as const;

const SHOWN = 5;

/** Heights of the empty places on the shelf, so that they do not read as a bar chart. */
const SPARE_HEIGHTS = [46, 58, 40, 52, 44];

export default function LiteratureSketch({ plan }: { plan: PlanReader }) {
  const sources = plan.list("literature", "databases");
  const papers = references(plan.text("literature", "links"));
  const words = wordCount(plan.text("literature", "evidence"));
  const gap = plan.text("literature", "gap");
  const places = plan.fields("literature").find((f) => f.key === "databases")?.options?.length ?? 0;
  const spare = Math.max(0, places - sources.length);

  return (
    <div className="space-y-5 px-4 py-4">
      {plan.asked("literature", "databases") && (
        <div>
          <Part>Where you searched{sources.length > 0 && ` · ${sources.length}`}</Part>
          <FieldLink
            field="databases"
            label={
              sources.length
                ? `Searched: ${sources.join(", ")}. Go to this question.`
                : "No sources chosen yet. Go to this question."
            }
            className="mt-2 block w-full"
          >
            <span className="flex min-h-[5.5rem] items-end gap-[3px] px-1">
              {sources.map((name, i) => {
                const text = SPINE[name] ?? name;
                return (
                  <span
                    key={name}
                    style={{ height: `${Math.max(64, text.length * 6 + 22) + ((i * 7) % 3) * 6}px` }}
                    className={`flex w-6 shrink-0 flex-col items-center justify-between rounded-t-sm py-1.5 ${BINDINGS[i % BINDINGS.length]}`}
                  >
                    <span aria-hidden className="h-0.5 w-3 bg-current opacity-50" />
                    <span className="text-[10px] font-medium leading-none [writing-mode:vertical-rl]">{text}</span>
                    <span aria-hidden className="h-0.5 w-3 bg-current opacity-50" />
                  </span>
                );
              })}
              {/* Room on the shelf for the places not searched. */}
              {Array.from({ length: spare }, (_, i) => (
                <span
                  key={i}
                  aria-hidden
                  style={{ height: `${SPARE_HEIGHTS[i % SPARE_HEIGHTS.length]}px` }}
                  className="w-6 shrink-0 rounded-t-sm border border-dashed border-step-mid/60"
                />
              ))}
            </span>
            {/* The shelf itself. */}
            <span aria-hidden className="block h-1.5 bg-step-deep" />
            <span aria-hidden className="mx-1 block h-1 bg-step-soft" />
            {sources.length === 0 && (
              <span className="mt-2 block text-xs leading-snug">
                <Blank>An empty shelf — tick where you searched.</Blank>
              </span>
            )}
          </FieldLink>
        </div>
      )}

      {plan.asked("literature", "links") && (
        <div>
          <Part>Key papers{papers.length > 0 && ` · ${papers.length}`}</Part>
          {papers.length ? (
            <ul className="mt-2 space-y-1.5">
              {papers.slice(0, SHOWN).map((p, i) => (
                <li
                  key={i}
                  className="flex items-start gap-2 border border-step-soft bg-white px-2 py-1.5 text-xs leading-snug shadow-sm"
                >
                  <span className="mt-px w-9 shrink-0 border border-step-mid bg-step-wash py-px text-center font-mono text-[9px] uppercase tracking-wide text-step-deep">
                    {KINDS[p.kind]}
                  </span>
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {p.title && <span className="block text-slate-800">{clip(p.title, 110)}</span>}
                    {p.href && (
                      <a
                        href={p.href}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="text-step-deep underline decoration-step-mid underline-offset-2 hover:decoration-step-deep"
                      >
                        {clip(p.source, 48)}
                        <span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    )}
                  </span>
                </li>
              ))}
              {papers.length > SHOWN && (
                <li className="pl-1 text-xs text-slate-600">
                  and {count(papers.length - SHOWN, "more paper")} in your list
                </li>
              )}
            </ul>
          ) : (
            <FieldLink field="links" className="mt-2 block w-full border border-dashed border-step-mid px-3 py-2.5 text-xs leading-snug hover:bg-step-wash">
              <Blank>No papers listed yet — add a link or DOI on each line.</Blank>
            </FieldLink>
          )}
        </div>
      )}

      {plan.asked("literature", "evidence") && (
        <div className="flex items-center gap-3">
          <Pages filled={words > 0} />
          <p className="text-xs leading-snug text-slate-700">
            {words > 0 ? (
              <>
                <span className="font-semibold text-slate-900">{count(words, "word")}</span> of abstracts
                or full text pasted for the AI to read.
              </>
            ) : (
              <Blank>No abstracts or full text pasted yet.</Blank>
            )}
          </p>
        </div>
      )}

      {plan.asked("literature", "gap") && (
        <div className="border-t border-dashed border-step-mid pt-4">
          <Part>The gap your study fills</Part>
          <FieldLink field="gap" className="mt-2 flex w-full items-end gap-3 rounded-sm hover:bg-step-wash">
            <span aria-hidden className="shrink-0">
              <span className="flex items-end gap-[3px] px-0.5">
                <span className="h-9 w-2.5 rounded-t-sm bg-step-ink" />
                <span className="h-11 w-2.5 rounded-t-sm bg-step-soft" />
                <span
                  className={`grid h-12 w-6 place-items-center rounded-t-sm border border-dashed ${
                    gap ? "border-step-deep bg-citron-200" : "border-step-ink bg-white"
                  }`}
                >
                  <span className="font-display text-sm font-semibold text-step-deep">{gap ? "!" : "?"}</span>
                </span>
                <span className="h-10 w-2.5 rounded-t-sm bg-step-deep" />
                <span className="h-8 w-2.5 rounded-t-sm border border-step-ink bg-white" />
              </span>
              <span className="block h-1 bg-step-deep" />
            </span>
            <span className="min-w-0 flex-1 pb-1 text-sm leading-snug [overflow-wrap:anywhere]">
              {gap ? (
                <span className="font-display italic text-slate-800">{clip(gap, 220)}</span>
              ) : (
                <span className="text-xs">
                  <Blank>What is still unknown? Name the space your study will fill.</Blank>
                </span>
              )}
            </span>
          </FieldLink>
        </div>
      )}
    </div>
  );
}

/** A small stack of pages, for the pasted abstracts. */
function Pages({ filled }: { filled: boolean }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      strokeWidth="1.5"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden
      className={`h-8 w-8 shrink-0 ${filled ? "text-step-deep" : "text-step-mid"}`}
    >
      <path d="M11 5.5h12.5a1 1 0 011 1V24" stroke="currentColor" />
      <rect
        x="7.5"
        y="8.5"
        width="14"
        height="18"
        rx="1"
        stroke="currentColor"
        strokeDasharray={filled ? undefined : "3 2.5"}
        className={filled ? "fill-step-wash" : "fill-white"}
      />
      {filled && <path d="M10.5 13h8M10.5 16.5h8M10.5 20h5" stroke="currentColor" />}
    </svg>
  );
}
