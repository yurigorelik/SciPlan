"use client";

import { useEffect, useRef, useState } from "react";
import {
  MAX_PDF_BYTES,
  type ImportMode,
  type PaperImportResult,
  type Unchecked,
  describeUnchecked,
} from "@/lib/paperImport";
import type { PlanData } from "@/lib/steps";

/** The paper just read into this plan, for the note that follows it. */
export interface PaperImportNote {
  source: string;
  fileName: string;
  /** Answers put into the plan, after leaving alone the ones the student already had. */
  paper: number;
  suggested: number;
  /** How many of the paper's numbers went into the sample-size calculator. */
  calcItems: number;
  /** Which questions about the student's own study were set to "not yet": "ethics", "registration". */
  ownStudy: string[];
  /** The AI did not reach every question. */
  incomplete: boolean;
}

type Stage = "uploading" | "framing" | "answering";

const STAGE_TEXT: Record<Stage, string> = {
  uploading: "Uploading the PDF…",
  framing: "Reading the paper and working out what kind of study it is…",
  answering: "Answering the questions that apply to that study, and looking for the numbers behind its sample size…",
};

const LIMIT_MB = Math.round(MAX_PDF_BYTES / 1024 / 1024);
const LOST = "The connection was lost while the paper was being read. Try again.";
const SIGNED_OUT = "You have been signed out, so the paper could not be read. Sign in again in another tab, then try again here.";
const NOT_APPLIED =
  "The paper was read, but its answers could not be put into the plan. Try again; if it happens again, start a new plan from the paper.";
/** The server sends something every 15 seconds; this long without a word means the connection has gone. */
const SILENCE_MS = 60_000;
/** The longest an upload may take before it is given up on, even on a slow connection. */
const UPLOAD_MS = 10 * 60_000;

const hasFiles = (types: readonly string[] | undefined) => Array.from(types ?? []).includes("Files");

/** "a", "a and b", "a, b and c". */
function listed(parts: string[]): string {
  const kept = parts.filter(Boolean);
  return kept.length < 3 ? kept.join(" and ") : `${kept.slice(0, -1).join(", ")} and ${kept[kept.length - 1]}`;
}

/** What was done about the answers that no paper can give. */
function ownStudyText(set: string[]): string {
  const ethics = set.includes("ethics");
  const registration = set.includes("registration");
  if (ethics && registration) {
    return "Ethics approval and registration are set to “not yet”: the paper’s own do not cover a new study.";
  }
  return ethics
    ? "Ethics approval is set to “not yet submitted”: the paper’s own does not cover a new study."
    : "Registration is set to “planned — not yet registered”: the paper’s own does not cover a new study.";
}

/**
 * Start a plan from a paper: upload the PDF of an article or protocol and have
 * the questions that apply to its study answered from it. The answers arrive
 * as drafts for the student to check and change.
 */
export default function PaperImport({
  plan,
  answered,
  saved,
  note,
  source,
  unchecked,
  onImported,
  onUndo,
  onDismiss,
  onCheckAll,
  onGoToUnchecked,
  onBusyChange,
}: {
  /** The plan as it stands, without the AI's output. */
  plan: PlanData;
  /** How many questions already have an answer. */
  answered: number;
  /** The plan has been saved at least once, so it has a link of its own. */
  saved: boolean;
  /** The paper read during this visit, while its import can still be undone. */
  note: PaperImportNote | null;
  /** The paper this plan was started from, on any visit. */
  source?: string;
  /** What came from the paper and has not been checked yet. */
  unchecked: Unchecked;
  /** Put a reading into the plan. False if none of it fits the plan as it is now, which is then left alone. */
  onImported: (result: PaperImportResult, mode: ImportMode, fileName: string) => boolean;
  onUndo: () => void;
  onDismiss: () => void;
  onCheckAll: () => void;
  onGoToUnchecked: () => void;
  /** Told when a reading starts and when it ends. */
  onBusyChange?: (busy: boolean) => void;
}) {
  // On a plan that is already under way the panel is a single line until asked for.
  const [asked, setAsked] = useState(false);
  const open = asked || (answered === 0 && !note);
  const [mode, setMode] = useState<ImportMode>("blank");
  // With nothing answered there is nothing to keep or replace, whatever was chosen before.
  const effective: ImportMode = answered > 0 ? mode : "blank";
  // The choice the reading under way was started with.
  const [busyMode, setBusyMode] = useState<ImportMode>("blank");
  const [stage, setStage] = useState<Stage | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // How a reading ended, when it is not an error and not a note: nothing in it fitted the plan.
  const [info, setInfo] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  // Dragging over a child fires leave and enter in turn; the count says when the file has really left.
  const dragDepth = useRef(0);
  const busy = stage !== null;

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  // The reading takes a minute or more, and the plan changes meanwhile: the
  // result goes to the handler of the latest render, not the one it started with.
  const handler = useRef(onImported);
  useEffect(() => {
    handler.current = onImported;
  });

  useEffect(() => {
    if (!busy) return;
    setSeconds(0);
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    // Leaving now would throw the reading away.
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      clearInterval(t);
      window.removeEventListener("beforeunload", warn);
    };
  }, [busy]);

  // A PDF dropped beside the drop zone would otherwise replace the page — and
  // an unsaved plan with it.
  useEffect(() => {
    const guard = (e: DragEvent) => {
      if (e.defaultPrevented || !hasFiles(e.dataTransfer?.types)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", guard);
    window.addEventListener("drop", guard);
    return () => {
      window.removeEventListener("dragover", guard);
      window.removeEventListener("drop", guard);
    };
  }, []);

  // Stop reading when the wizard is left.
  useEffect(() => () => request.current?.abort(), []);

  async function read(file: File, chosen: ImportMode) {
    setError(null);
    setInfo(null);
    // The panel stays open, whatever is answered meanwhile, until the outcome has been seen.
    setAsked(true);
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
      setError("That file is not a PDF. Save or export the paper as a PDF and upload that.");
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setError(
        `That PDF is too large to read (the limit is ${LIMIT_MB} MB). Upload the article without its supplements, or a compressed copy.`,
      );
      return;
    }

    const form = new FormData();
    form.set("file", file);
    form.set("plan", JSON.stringify(plan));
    form.set("mode", chosen);

    const controller = new AbortController();
    request.current = controller;
    let lost = false;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    // Gives the request up as lost if this long passes without a word from the server.
    const wait = (ms: number) => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        lost = true;
        controller.abort();
      }, ms);
    };

    setBusyMode(chosen);
    setStage("uploading");
    let result: PaperImportResult | null = null;
    try {
      wait(UPLOAD_MS);
      const res = await fetch("/api/ai/import", { method: "POST", body: form, signal: controller.signal });
      if (!res.ok || !res.body) {
        const json = await res.json().catch(() => ({}));
        throw new Error(
          res.status === 401
            ? SIGNED_OUT
            : json.error ||
                (res.status === 413
                  ? "That PDF is too large to upload. Try the article without its supplements, or a compressed copy."
                  : "The paper could not be read. Try again."),
        );
      }

      // The answer arrives as JSON lines: progress, then the result or an error.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      wait(SILENCE_MS);
      reading: for (;;) {
        const { done, value } = await reader.read();
        wait(SILENCE_MS);
        buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line);
          if (event.type === "stage" && event.stage in STAGE_TEXT) setStage(event.stage as Stage);
          else if (event.type === "error") throw new Error(String(event.error || "The paper could not be read. Try again."));
          else if (event.type === "result") {
            // The result is the last thing sent: it is used at once, whatever becomes of the connection.
            result = event as PaperImportResult;
            break reading;
          }
        }
        if (done) break;
      }
      reader.cancel().catch(() => {});
      if (!result) throw new Error(LOST);
    } catch (e) {
      if (controller.signal.aborted && !lost) {
        // Cancelled by the student: nothing to report.
      } else if (lost || e instanceof TypeError || e instanceof SyntaxError) {
        setError(LOST);
      } else {
        setError(e instanceof Error ? e.message : "The paper could not be read. Try again.");
      }
      return;
    } finally {
      clearTimeout(watchdog);
      if (request.current === controller) request.current = null;
      setStage(null);
    }

    let applied: boolean;
    try {
      applied = handler.current(result, chosen, file.name);
    } catch (e) {
      console.error(e);
      setError(NOT_APPLIED);
      return;
    }
    if (applied) setAsked(false);
    else {
      setInfo(
        `The paper was read, but none of its answers fit this plan as it is now, so nothing was changed.${
          chosen === "blank"
            ? " To start again from the paper’s study instead, choose to replace the answers already given and read it again."
            : ""
        }`,
      );
    }
  }

  const drafted = note ? note.paper + note.suggested + note.ownStudy.length : 0;
  const toCheck = describeUnchecked(unchecked);
  // What a screen reader is told as the reading goes on. The region is always
  // there, so that each change of its text is announced.
  const said = busy
    ? STAGE_TEXT[stage!]
    : note
      ? `Filled in from a paper: ${drafted} answer${drafted === 1 ? "" : "s"} drafted. Check them in each section.`
      : "";

  return (
    <section id="from-paper" aria-label="Start from a paper" className="mb-6 scroll-mt-24">
      <p role="status" className="sr-only">
        {said}
      </p>
      {note ? (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border border-citron-400 bg-citron-50 px-5 py-4">
          <div className="min-w-0 max-w-3xl">
            <p className="eyebrow mb-1 text-citron-900">Filled in from a paper</p>
            <p className="break-words text-sm font-medium text-slate-900">{note.source || note.fileName}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
              {drafted} answer{drafted === 1 ? "" : "s"} drafted across the sections:{" "}
              {listed([
                `${note.paper} taken from the paper`,
                note.suggested > 0 ? `${note.suggested} suggested where the paper does not say` : "",
                note.ownStudy.length > 0 ? `${note.ownStudy.length === 1 ? "one" : "two"} about your own study` : "",
              ])}
              .{" "}
              {note.calcItems > 0 && (
                <>
                  The sample-size calculator is set up with {note.calcItems} of the paper&rsquo;s own number
                  {note.calcItems === 1 ? "" : "s"}.{" "}
                </>
              )}
              They describe the paper&rsquo;s study, so go through the sections and change whatever your own
              study will do differently.
            </p>
            {note.ownStudy.length > 0 && (
              <p className="mt-1.5 text-sm leading-relaxed text-slate-700">{ownStudyText(note.ownStudy)}</p>
            )}
            {note.incomplete && (
              <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                The AI did not get to every question, so some are still unanswered. Use &ldquo;Draft the
                unanswered&rdquo; in a section to finish them.
              </p>
            )}
            {!saved && (
              <p className="mt-1.5 text-sm font-medium leading-relaxed text-slate-900">
                This plan is not saved yet. Use &ldquo;Save &amp; get link&rdquo; above to keep it.
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button onClick={onUndo} className="btn btn-secondary btn-xs">
              Undo the import
            </button>
            <button onClick={onDismiss} className="btn btn-quiet btn-xs">
              Dismiss
            </button>
          </div>
        </div>
      ) : (
        source &&
        unchecked.total > 0 && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border border-citron-400 bg-citron-50 px-5 py-3">
            <p className="min-w-0 max-w-3xl text-sm leading-relaxed text-slate-700">
              <span className="font-medium text-slate-900">
                {toCheck.what.charAt(0).toUpperCase() + toCheck.what.slice(1)} from a paper{" "}
                {toCheck.plural ? "are" : "is"} still to check.
              </span>{" "}
              <span className="break-words">This plan was started from {source}.</span>
            </p>
            <div className="flex shrink-0 items-center gap-2">
              <button onClick={onGoToUnchecked} className="btn btn-secondary btn-xs">
                Go to the first
              </button>
              <button onClick={onCheckAll} className="btn btn-quiet btn-xs">
                Mark all as checked
              </button>
            </div>
          </div>
        )
      )}

      {!open && !busy ? (
        !note && (
          <button onClick={() => setAsked(true)} className="btn btn-quiet btn-xs -ml-2">
            <PaperIcon />
            Fill in from a paper (PDF)
          </button>
        )
      ) : (
        <div
          onDragEnter={(e) => {
            if (!hasFiles(e.dataTransfer.types)) return;
            e.preventDefault();
            dragDepth.current++;
            if (!busy) setDragging(true);
          }}
          onDragOver={(e) => {
            if (!hasFiles(e.dataTransfer.types)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = busy ? "none" : "copy";
          }}
          onDragLeave={() => {
            dragDepth.current = Math.max(0, dragDepth.current - 1);
            if (dragDepth.current === 0) setDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            dragDepth.current = 0;
            setDragging(false);
            if (busy) return;
            const files = e.dataTransfer.files;
            if (files && files.length > 1) {
              setInfo(null);
              setError("Drop one PDF at a time: a plan is started from a single paper.");
              return;
            }
            const file = files?.[0];
            if (file) read(file, effective);
          }}
          className={`border border-dashed px-5 py-5 transition ${
            dragging ? "border-brand-700 bg-citron-50" : "border-slate-300 bg-white"
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
            <div className="min-w-0 max-w-2xl">
              <p className="eyebrow mb-1">Shortcut · start from a paper</p>
              <h2 className="font-display text-xl font-semibold leading-snug text-slate-900">
                Planning a study like one you have read?
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                Upload the PDF of an article, preprint or protocol. SciPlan reads it and answers the questions
                that apply to its study, from the research question to the statistical methods, and sets up
                the sample-size calculation from its numbers where it gives them. Then change what you would
                do differently and generate the protocol for your own study.
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                The PDF is sent to the AI service to be read; SciPlan does not keep the file. The answers
                drawn from it are saved with your plan, like any other answers.
              </p>
            </div>

            <div className="flex shrink-0 flex-col items-start gap-2">
              <input
                ref={input}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                id="paper-file"
                tabIndex={-1}
                aria-hidden
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  // Cleared at once, so that the same file can be chosen again after a refusal.
                  e.target.value = "";
                  if (file) read(file, effective);
                }}
              />
              {/* Not disabled while busy, which would take the keyboard focus away from it. */}
              <button
                type="button"
                onClick={() => {
                  if (!busy) input.current?.click();
                }}
                aria-disabled={busy || undefined}
                className={`btn btn-primary ${busy ? "cursor-not-allowed opacity-40" : ""}`}
              >
                <PaperIcon />
                Choose a PDF
              </button>
              <p className="font-mono text-[10px] uppercase tracking-label text-slate-500">
                or drop it here · up to {LIMIT_MB} MB
              </p>
            </div>
          </div>

          {answered > 0 && !busy && (
            <fieldset className="mt-4 border-t border-slate-200 pt-3">
              <legend className="sr-only">What to do with the answers already in this plan</legend>
              <p className="mb-1.5 text-xs text-slate-500">
                This plan already has {answered} answer{answered === 1 ? "" : "s"}.
              </p>
              <div className="flex flex-wrap gap-x-6 gap-y-1.5 text-sm text-slate-700">
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="paper-mode"
                    checked={mode === "blank"}
                    onChange={() => setMode("blank")}
                  />
                  Keep them, and fill in only what is unanswered
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="paper-mode"
                    checked={mode === "replace"}
                    onChange={() => setMode("replace")}
                  />
                  Replace them with the paper&rsquo;s study
                </label>
              </div>
            </fieldset>
          )}

          {busy && (
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-slate-200 pt-3">
              <span
                aria-hidden
                className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-slate-300 border-t-brand-700 motion-reduce:animate-none"
              />
              <p className="min-w-0 flex-1 text-sm text-slate-700">
                {STAGE_TEXT[stage!]}{" "}
                <span className="text-slate-500">
                  <span aria-hidden>{seconds >= 5 && `${seconds} s. `}</span>A long paper takes a minute or two.
                  Keep this page open
                  {busyMode === "blank"
                    ? "; you can go on working in the sections below"
                    : "; anything you answer meanwhile will be replaced as well"}
                  .
                </span>
              </p>
              <button onClick={() => request.current?.abort()} className="btn btn-secondary btn-xs shrink-0">
                Cancel
              </button>
            </div>
          )}

          {error && (
            <p role="alert" className="mt-4 border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          {info && (
            <p role="alert" className="mt-4 border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-700">
              {info}
            </p>
          )}

          {answered > 0 && !busy && (
            <button onClick={() => setAsked(false)} className="btn btn-quiet btn-xs -ml-2 mt-2">
              Close
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function PaperIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5" aria-hidden>
      <path
        d="M4 1.8h5.2L12.5 5v9.2H4V1.8Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M9 2v3.2h3.3M6 8.2h4.4M6 10.8h4.4" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}
