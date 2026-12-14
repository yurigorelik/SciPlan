"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  STEPS,
  REVIEW_STEP,
  SERVER_OWNED_KEYS,
  PlanData,
  asPlanData,
  emptyPlan,
  stepProgress,
  planProgress,
  visibleFields,
  allFields,
  isFieldRemoved,
  isStepSkipped,
  hasValue,
  type CustomFieldDef,
  type FieldDef,
  type FieldValue,
  type FinalizeStatus,
} from "@/lib/steps";
import { asCalcState, type CalcState, type FeasibilityState } from "@/lib/stats";
import { withArticle } from "@/lib/designs";
import { protocolSectionTitles } from "@/lib/designPrompts";
import { planFingerprint, protocolFingerprint } from "@/lib/planText";
import {
  type AnswerBasis,
  type ImportMode,
  type PaperImportResult,
  type Unchecked,
  applyPaperImport,
  describeUnchecked,
  revertPaperImport,
  uncheckedFromPaper,
} from "@/lib/paperImport";
import { stillFromPaper } from "@/lib/paperCalc";
import PaperCalcNote from "./PaperCalcNote";
import PaperImport, { type PaperImportNote } from "./PaperImport";
import SampleSizePlanner from "./SampleSizePlanner";
import Markdown from "./Markdown";
import { readPlan } from "@/lib/journey";
import JourneyRoute from "./journey/JourneyRoute";
import StageBanner from "./journey/StageBanner";
import { SketchPanel } from "./journey/Sketch";
import { stageFor, stageOf } from "./journey/stages";
import QuestionSketch from "./journey/sketches/QuestionSketch";
import LiteratureSketch from "./journey/sketches/LiteratureSketch";
import DesignSketch from "./journey/sketches/DesignSketch";
import ParticipantsSketch from "./journey/sketches/ParticipantsSketch";
import VariablesSketch from "./journey/sketches/VariablesSketch";
import SampleStrip from "./journey/sketches/SampleStrip";
import AnalysisSketch from "./journey/sketches/AnalysisSketch";
import { Arrival, Itinerary } from "./journey/sketches/Itinerary";

const TABS = [...STEPS, REVIEW_STEP];

/**
 * What the browser sends when it saves: the plan without the AI's output and
 * job state. Those belong to the server, which ignores them in a save anyway —
 * leaving them out keeps every autosave small.
 */
function withoutServerFields(data: PlanData): PlanData {
  const out: Record<string, unknown> = { ...data };
  for (const key of SERVER_OWNED_KEYS) delete out[key];
  return out as PlanData;
}

/** The AI's output and job state from a plan the server just returned. */
function serverFields(data: PlanData): Partial<PlanData> {
  const out: Record<string, unknown> = {};
  for (const key of SERVER_OWNED_KEYS) out[key] = data[key];
  return out as Partial<PlanData>;
}

const settled = (s?: FinalizeStatus) => s === "done" || s === "error";

/** Marks a value the AI drafted and the student hasn't accepted yet. */
type DraftMark = {
  previous: FieldValue | null;
  /** For an answer read from an uploaded paper: stated there, or proposed because it was silent. */
  basis?: AnswerBasis;
  /** The mark on the answer this draft replaced, which undoing the draft puts back. */
  replaced?: DraftMark;
};

/** The plan on either side of reading a paper into it, so the import can be undone. */
type ImportSnapshot = {
  before: PlanData;
  after: PlanData;
  drafted: Record<string, DraftMark>;
};

/** The parts of a plan that reading a paper sets. */
const IMPORT_KEYS = ["answers", "title", "paperMarks", "paperSource", "calc", "paperCalc"] as const;

/** A plan with those parts taken from another. */
function withImportFields(plan: PlanData, from: PlanData): PlanData {
  const out: Record<string, unknown> = { ...plan };
  for (const key of IMPORT_KEYS) {
    if (from[key] === undefined) delete out[key];
    else out[key] = from[key];
  }
  return out as PlanData;
}

/**
 * What the wizard passes on to itself across a plan's first save. Saving gives
 * the plan an address of its own, and the page there starts afresh: without
 * this, the section the student was in, the marks on drafted answers and the
 * means to undo a paper's import would be lost on the way.
 */
type Handover = {
  id: string;
  current: number;
  drafted: Record<string, DraftMark>;
  importNote: PaperImportNote | null;
  importSnapshot: ImportSnapshot | null;
};
let handover: Handover | null = null;

/** Why a plan that is not saved yet cannot be saved while a paper is read into it. */
const READING_UNSAVED =
  "A paper is still being read into this plan. Wait until it is done: saving the plan for the first time now would stop the reading.";

/** A draft that arrives after a paper's answers went into the plan, or came out of it, is not used. */
const STALE_DRAFT = "The plan changed while this was being drafted, so the draft was not used. Draft it again.";

export default function Wizard({
  initialData,
  initialId,
  readOnly = false,
  readOnlyReason,
}: {
  initialData?: PlanData;
  initialId?: string;
  readOnly?: boolean;
  readOnlyReason?: string;
}) {
  const router = useRouter();
  // What the page before passed on, if this plan has just been saved for the first time.
  const [taken] = useState(() => (handover && handover.id === initialId ? handover : null));
  useEffect(() => {
    if (handover && handover.id === initialId) handover = null;
  }, [initialId]);
  const [data, setData] = useState<PlanData>(initialData ?? emptyPlan());
  const [planId, setPlanId] = useState<string | undefined>(initialId);
  const [current, setCurrent] = useState(taken?.current ?? 0);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [output, setOutput] = useState(initialData?.summary || "");
  const [status, setStatus] = useState<FinalizeStatus>(
    initialData?.finalizeStatus ?? (initialData?.summary ? "done" : "idle"),
  );
  const [finalizeError, setFinalizeError] = useState(
    initialData?.finalizeError || "",
  );
  const [protocol, setProtocol] = useState(initialData?.protocol || "");
  const [protocolStatus, setProtocolStatus] = useState<FinalizeStatus>(
    initialData?.protocolStatus ?? (initialData?.protocol ? "done" : "idle"),
  );
  const [protocolError, setProtocolError] = useState(
    initialData?.protocolError || "",
  );

  // AI drafting state, keyed "<stepId>:<fieldKey>" (or "<stepId>:*" for a
  // whole section).
  const [drafting, setDrafting] = useState<Set<string>>(new Set());
  // Answers taken from a paper stay marked, from one visit to the next, until checked.
  const [drafted, setDrafted] = useState<Record<string, DraftMark>>(
    () =>
      taken?.drafted ??
      Object.fromEntries(
        Object.entries(initialData?.paperMarks ?? {}).map(([token, basis]) => [
          token,
          { previous: null, basis },
        ]),
      ),
  );
  const [draftError, setDraftError] = useState<string | null>(null);
  // The last paper read into the plan, and the plan as it was before it.
  const [importNote, setImportNote] = useState<PaperImportNote | null>(taken?.importNote ?? null);
  const importSnapshot = useRef<ImportSnapshot | null>(taken?.importSnapshot ?? null);
  // Moves on whenever a paper's answers go into the plan or come out of it.
  const importEpoch = useRef(0);
  // A paper is being read into the plan.
  const [reading, setReading] = useState(false);
  const readingNow = useRef(false);
  const onReadingChange = useCallback((busy: boolean) => {
    readingNow.current = busy;
    setReading(busy);
  }, []);
  // The stage's sketch can be folded away on a narrow screen; it stays that way from stage to stage.
  const [sketchOpen, setSketchOpen] = useState(true);

  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The plan as it is right now, for code that finishes after a network call.
  const latest = useRef(data);
  useEffect(() => {
    latest.current = data;
  }, [data]);
  // What a first save passes on to the page it moves to.
  const passOn = useRef<Omit<Handover, "id">>({ current, drafted, importNote, importSnapshot: null });
  useEffect(() => {
    passOn.current = { current, drafted, importNote, importSnapshot: importSnapshot.current };
  });

  const isReview = current === STEPS.length;
  const step = isReview ? null : STEPS[current];
  const skipped = !!step && isStepSkipped(data, step.id);
  const progress = useMemo(() => planProgress(data), [data]);
  const stage = stageOf(isReview ? REVIEW_STEP.id : step!.id);
  // The plan as the sketches read it: only answers that are part of it now.
  const plan = useMemo(() => readPlan(data), [data]);
  // What came from a paper and has not been checked yet.
  const unchecked = useMemo(() => uncheckedFromPaper(data), [data]);
  // The paper's numbers that are still in the sample-size calculator.
  const calcFromPaper = useMemo(
    () => stillFromPaper(asCalcState(data.calc), data.paperCalc),
    [data.calc, data.paperCalc],
  );
  // The stops on the route: every section with its progress, then the review.
  const stops = useMemo(
    () =>
      TABS.map((s, i) => {
        const section = i < STEPS.length ? STEPS[i] : null;
        const p = section ? stepProgress(data, section) : { filled: 0, total: 0 };
        return {
          id: s.id,
          short: s.short,
          filled: p.filled,
          total: p.total,
          skipped: !!section && isStepSkipped(data, s.id),
          toCheck: section ? (unchecked.byStep[s.id] ?? 0) : 0,
        };
      }),
    [data, unchecked],
  );

  // ── Plan edits ───────────────────────────────────────────────────────────

  const applyValue = useCallback(
    (stepId: string, key: string, value: FieldValue) => {
      setData((prev) => ({
        ...prev,
        answers: {
          ...prev.answers,
          [stepId]: { ...prev.answers[stepId], [key]: value },
        },
      }));
      setDirty(true);
    },
    [],
  );

  function editField(stepId: string, key: string, value: FieldValue) {
    clearMark(`${stepId}:${key}`);
    applyValue(stepId, key, value);
  }

  // The sample-size calculation and the feasibility check are part of the plan.
  const setCalc = useCallback((calc: CalcState) => {
    setData((prev) => ({ ...prev, calc }));
    setDirty(true);
  }, []);

  const setFeasibility = useCallback((feasibility: FeasibilityState) => {
    setData((prev) => ({ ...prev, feasibility }));
    setDirty(true);
  }, []);

  function clearMark(token: string) {
    setDrafted((prev) => {
      if (!(token in prev)) return prev;
      const next = { ...prev };
      delete next[token];
      return next;
    });
    if (latest.current.paperMarks?.[token]) {
      setData((prev) => {
        const paperMarks = { ...prev.paperMarks };
        delete paperMarks[token];
        return { ...prev, paperMarks };
      });
      setDirty(true);
    }
  }

  function undoDraft(stepId: string, key: string) {
    const token = `${stepId}:${key}`;
    const mark = drafted[token];
    applyValue(stepId, key, mark?.previous ?? "");
    const replaced = mark?.replaced;
    if (!replaced) {
      clearMark(token);
      return;
    }
    // The answer the draft replaced comes back with its own mark: from the paper, still to check.
    setDrafted((prev) => ({ ...prev, [token]: replaced }));
    const basis = replaced.basis;
    if (basis) setData((prev) => ({ ...prev, paperMarks: { ...prev.paperMarks, [token]: basis } }));
  }

  // A removed question keeps its mark, so that it is still to check if it is put back.
  function removeField(stepId: string, key: string) {
    setData((prev) => {
      const list = prev.removed?.[stepId] ?? [];
      if (list.includes(key)) return prev;
      return {
        ...prev,
        removed: { ...prev.removed, [stepId]: [...list, key] },
      };
    });
    setDirty(true);
  }

  function restoreField(stepId: string, key: string) {
    setData((prev) => ({
      ...prev,
      removed: {
        ...prev.removed,
        [stepId]: (prev.removed?.[stepId] ?? []).filter((k) => k !== key),
      },
    }));
    setDirty(true);
  }

  function toggleSkipStep(stepId: string) {
    setData((prev) => {
      const list = prev.skippedSteps ?? [];
      return {
        ...prev,
        skippedSteps: list.includes(stepId)
          ? list.filter((s) => s !== stepId)
          : [...list, stepId],
      };
    });
    setDirty(true);
  }

  function addCustomField(stepId: string, label: string, type: CustomFieldDef["type"]) {
    const key = `custom:${Date.now().toString(36)}${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    setData((prev) => ({
      ...prev,
      customFields: {
        ...prev.customFields,
        [stepId]: [...(prev.customFields?.[stepId] ?? []), { key, label, type }],
      },
    }));
    setDirty(true);
  }

  function deleteCustomField(stepId: string, key: string) {
    clearMark(`${stepId}:${key}`);
    setData((prev) => {
      const answers = { ...(prev.answers[stepId] ?? {}) };
      delete answers[key];
      return {
        ...prev,
        answers: { ...prev.answers, [stepId]: answers },
        customFields: {
          ...prev.customFields,
          [stepId]: (prev.customFields?.[stepId] ?? []).filter(
            (f) => f.key !== key,
          ),
        },
        removed: {
          ...prev.removed,
          [stepId]: (prev.removed?.[stepId] ?? []).filter((k) => k !== key),
        },
      };
    });
    setDirty(true);
  }

  // ── AI drafting ──────────────────────────────────────────────────────────

  function startDraft(token: string) {
    setDraftError(null);
    setDrafting((prev) => new Set(prev).add(token));
  }

  function endDraft(token: string) {
    setDrafting((prev) => {
      const next = new Set(prev);
      next.delete(token);
      return next;
    });
  }

  async function draftField(stepId: string, field: FieldDef) {
    const token = `${stepId}:${field.key}`;
    const epoch = importEpoch.current;
    startDraft(token);
    try {
      const res = await fetch("/api/ai/fill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: data, stepId, fieldKey: field.key }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not draft an answer.");
      if (epoch !== importEpoch.current) {
        setDraftError(STALE_DRAFT);
        return;
      }
      const previous = latest.current.answers[stepId]?.[field.key] ?? null;
      // A draft is the AI's, not the paper's: an answer from the paper that it
      // replaces loses its mark, which undoing the draft puts back.
      setData((prev) => {
        const next: PlanData = {
          ...prev,
          answers: { ...prev.answers, [stepId]: { ...prev.answers[stepId], [field.key]: json.value as FieldValue } },
        };
        if (prev.paperMarks?.[token]) {
          const paperMarks = { ...prev.paperMarks };
          delete paperMarks[token];
          next.paperMarks = paperMarks;
        }
        return next;
      });
      setDirty(true);
      setDrafted((prev) => ({ ...prev, [token]: { previous, ...(prev[token] ? { replaced: prev[token] } : {}) } }));
    } catch (e) {
      setDraftError(e instanceof Error ? e.message : "Could not draft an answer.");
    } finally {
      endDraft(token);
    }
  }

  async function draftSection(stepId: string) {
    const token = `${stepId}:*`;
    const epoch = importEpoch.current;
    startDraft(token);
    try {
      const res = await fetch("/api/ai/fill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: data, stepId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not draft this section.");
      const values = (json.values ?? {}) as Record<string, FieldValue>;
      const keys = Object.keys(values);
      if (!keys.length) {
        setDraftError("Nothing left to draft in this section.");
        return;
      }
      if (epoch !== importEpoch.current) {
        setDraftError(STALE_DRAFT);
        return;
      }
      setData((prev) => {
        const paperMarks = { ...prev.paperMarks };
        for (const k of keys) delete paperMarks[`${stepId}:${k}`];
        return {
          ...prev,
          answers: {
            ...prev.answers,
            [stepId]: { ...prev.answers[stepId], ...values },
          },
          ...(prev.paperMarks ? { paperMarks } : {}),
        };
      });
      setDirty(true);
      setDrafted((prev) => {
        const next = { ...prev };
        for (const k of keys) next[`${stepId}:${k}`] = { previous: null };
        return next;
      });
    } catch (e) {
      setDraftError(e instanceof Error ? e.message : "Could not draft this section.");
    } finally {
      endDraft(token);
    }
  }

  // ── Starting from a paper ────────────────────────────────────────────────

  function applyImport(result: PaperImportResult, mode: ImportMode, fileName: string): boolean {
    // The plan as it is now, which may have moved on while the paper was read.
    const before = latest.current;
    const applied = applyPaperImport(before, result, mode, fileName);
    // Nothing in the reading fits the plan as it is now: it is left alone.
    if (!Object.keys(applied.marks).length && !applied.calcItems) return false;
    importEpoch.current++;
    importSnapshot.current = { before, after: applied.plan, drafted };

    const marks: Record<string, DraftMark> = mode === "replace" ? {} : { ...drafted };
    for (const [token, basis] of Object.entries(applied.marks)) {
      const at = token.indexOf(":");
      const previous = before.answers[token.slice(0, at)]?.[token.slice(at + 1)] ?? null;
      marks[token] = { previous, basis };
    }
    setData((prev) => withImportFields(prev, applied.plan));
    setDrafted(marks);
    setDirty(true);
    setImportNote({
      source: result.source,
      fileName,
      paper: applied.paper,
      suggested: applied.suggested,
      calcItems: applied.calcItems,
      ownStudy: applied.ownStudy,
      incomplete: !!result.incomplete,
    });
    // Back to the first section to go through the answers, unless the student
    // is typing an answer somewhere, which would be pulled away from under them.
    const focused = document.activeElement;
    const typing =
      focused instanceof HTMLElement &&
      focused.matches("input, textarea, select, [contenteditable='true']") &&
      !focused.closest("#from-paper");
    if (!typing) setCurrent(0);
    return true;
  }

  function undoImport() {
    const snapshot = importSnapshot.current;
    if (!snapshot) return;
    // Only what is still as the import left it goes back; later work stays.
    const { plan, reverted } = revertPaperImport(latest.current, snapshot.before, snapshot.after);
    importEpoch.current++;
    setData((prev) => withImportFields(prev, plan));
    setDrafted((prev) => {
      const next = { ...prev };
      for (const token of reverted) {
        if (snapshot.drafted[token]) next[token] = snapshot.drafted[token];
        else delete next[token];
      }
      return next;
    });
    setDirty(true);
    importSnapshot.current = null;
    setImportNote(null);
  }

  /**
   * Accept what is counted as still to check from a paper, the calculator's
   * numbers included. Answers in skipped sections or removed questions, which
   * are not counted, keep their marks for when they are put back.
   */
  function checkAllFromPaper() {
    const counted = new Set(unchecked.tokens);
    const calc = unchecked.calc;
    setDrafted((prev) => Object.fromEntries(Object.entries(prev).filter(([token]) => !counted.has(token))));
    setData((prev) => {
      const next: PlanData = {
        ...prev,
        paperMarks: Object.fromEntries(Object.entries(prev.paperMarks ?? {}).filter(([token]) => !counted.has(token))),
      };
      if (calc) delete next.paperCalc;
      return next;
    });
    setDirty(true);
  }

  /** Accept every drafted answer in one section. */
  function checkSection(stepId: string) {
    const here = (token: string) => token.startsWith(`${stepId}:`);
    setDrafted((prev) => Object.fromEntries(Object.entries(prev).filter(([token]) => !here(token))));
    if (Object.keys(latest.current.paperMarks ?? {}).some(here)) {
      setData((prev) => ({
        ...prev,
        paperMarks: Object.fromEntries(Object.entries(prev.paperMarks ?? {}).filter(([token]) => !here(token))),
      }));
      setDirty(true);
    }
  }

  /** The calculator's numbers are the student's own from here on. */
  function dismissCalcNote() {
    setData((prev) => {
      const next: PlanData = { ...prev };
      delete next.paperCalc;
      return next;
    });
    setDirty(true);
  }

  function goToUnchecked() {
    const index = STEPS.findIndex((s) => s.id === unchecked.firstStep);
    if (index >= 0) setCurrent(index);
  }

  // ── Persistence ──────────────────────────────────────────────────────────

  const persist = useCallback(
    async (): Promise<string> => {
      // The first save moves the plan to a page of its own, which would stop a reading under way.
      if (!planId && readingNow.current) throw new Error(READING_UNSAVED);
      const payload = withoutServerFields(data);
      if (planId) {
        const res = await fetch(`/api/plans/${planId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: payload.title, data: payload }),
        });
        if (!res.ok) {
          const json = await res.json().catch(() => ({}));
          throw new Error(json.error || "Could not save.");
        }
        return planId;
      }
      const res = await fetch("/api/plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: payload.title, data: payload }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not save.");
      handover = { id: json.id, ...passOn.current, importSnapshot: importSnapshot.current };
      setPlanId(json.id);
      router.replace(`/plan/${json.id}`);
      return json.id as string;
    },
    [data, planId, router],
  );

  // Autosave: once the plan exists, debounce edits and save automatically.
  useEffect(() => {
    if (!dirty || !planId || readOnly) return;
    const t = setTimeout(async () => {
      const saved = data;
      try {
        setSaving(true);
        await persist();
        // An edit made while the save was in flight is still unsaved: leave
        // the plan marked dirty so the next autosave picks it up.
        if (latest.current === saved) {
          setDirty(false);
          setSaveMsg("All changes saved");
        }
      } catch (e) {
        setSaveMsg(e instanceof Error ? e.message : "Could not save.");
      } finally {
        setSaving(false);
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [dirty, data, planId, readOnly, persist]);

  // A plan filled in from a paper and not saved yet would be lost with the page.
  const unsavedImport = !planId && !readOnly && !!data.paperSource;
  useEffect(() => {
    if (!unsavedImport) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsavedImport]);

  // Scroll back to the top when moving between steps — at once for anyone who
  // has asked their device for less motion.
  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
  }, [current]);

  async function save() {
    const saved = data;
    setSaving(true);
    setSaveMsg(null);
    try {
      await persist();
      if (latest.current === saved) setDirty(false);
      setSaveMsg(
        planId ? "All changes saved" : "Saved — this plan now has its own link.",
      );
    } catch (e) {
      setSaveMsg(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  // ── Background jobs (review + protocol) ──────────────────────────────────

  const poll = useCallback((id: string) => {
    if (pollRef.current) clearTimeout(pollRef.current);
    const tick = async () => {
      let keepGoing = true;
      try {
        const res = await fetch(`/api/plans/${id}`, { cache: "no-store" });
        if (res.ok) {
          const plan = await res.json();
          const d = asPlanData(plan.data);

          if (d.finalizeStatus === "done") {
            setStatus("done");
            setOutput(d.summary || "");
          } else if (d.finalizeStatus === "error") {
            setStatus("error");
            setFinalizeError(d.finalizeError || "The AI review failed.");
          }

          if (d.protocolStatus === "done") {
            setProtocolStatus("done");
            setProtocol(d.protocol || "");
          } else if (d.protocolStatus === "error") {
            setProtocolStatus("error");
            setProtocolError(
              d.protocolError || "The protocol could not be generated.",
            );
          }

          if (settled(d.finalizeStatus) || settled(d.protocolStatus)) {
            setData((p) => ({ ...p, ...serverFields(d) }));
          }

          keepGoing =
            d.finalizeStatus === "processing" || d.protocolStatus === "processing";
        }
      } catch {
        // transient error — keep polling
      }
      if (keepGoing) pollRef.current = setTimeout(tick, 4000);
    };
    pollRef.current = setTimeout(tick, 3000);
  }, []);

  // Resume polling if a job was already running when the page loaded.
  useEffect(() => {
    if (
      planId &&
      (initialData?.finalizeStatus === "processing" ||
        initialData?.protocolStatus === "processing")
    ) {
      poll(planId);
    }
    return () => {
      if (pollRef.current) clearTimeout(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function finalize() {
    const saved = data;
    setStatus("processing");
    setFinalizeError("");
    try {
      // Save first, so the review sees exactly what is on screen.
      const id = await persist();
      if (latest.current === saved) setDirty(false);
      const res = await fetch(`/api/plans/${id}/finalize`, { method: "POST" });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error || "Could not start the AI review.");
      }
      poll(id);
    } catch (e) {
      setStatus("error");
      setFinalizeError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }

  async function generateProtocol() {
    const saved = data;
    setProtocolStatus("processing");
    setProtocolError("");
    try {
      const id = await persist();
      if (latest.current === saved) setDirty(false);
      const res = await fetch(`/api/plans/${id}/protocol`, { method: "POST" });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error || "Could not start the protocol.");
      }
      poll(id);
    } catch (e) {
      setProtocolStatus("error");
      setProtocolError(
        e instanceof Error ? e.message : "Could not generate the protocol.",
      );
    }
  }

  // ── Navigation ───────────────────────────────────────────────────────────

  function go(delta: number) {
    setCurrent((c) => {
      let next = c + delta;
      while (next > 0 && next < STEPS.length && isStepSkipped(data, STEPS[next].id)) {
        next += delta;
      }
      return Math.max(0, Math.min(TABS.length - 1, next));
    });
  }

  const removedKeys = step ? (data.removed?.[step.id] ?? []) : [];
  const removedFields = step
    ? allFields(data, step).filter((f) => removedKeys.includes(f.key))
    : [];
  const pendingCount = step
    ? visibleFields(data, step).filter(
        (f) => !hasValue(data.answers[step.id]?.[f.key]),
      ).length
    : 0;
  // Drafted answers in this section that have not been accepted yet.
  const draftedCount = step
    ? visibleFields(data, step).filter((f) => `${step.id}:${f.key}` in drafted).length
    : 0;

  // Each section draws its own picture of the answers given so far. The
  // sample-size section has its summary across the top instead.
  const sketch =
    !step || skipped ? null : step.id === "question" ? (
      <QuestionSketch
        plan={plan}
        readOnly={readOnly}
        onUse={(sentence) => editField("question", "question", sentence)}
      />
    ) : step.id === "literature" ? (
      <LiteratureSketch plan={plan} />
    ) : step.id === "design" ? (
      <DesignSketch
        plan={plan}
        readOnly={readOnly}
        onChoose={(label) => editField("design", "design", label)}
      />
    ) : step.id === "participants" ? (
      <ParticipantsSketch
        plan={plan}
        onGoToStage={(id) => setCurrent(STEPS.findIndex((s) => s.id === id))}
      />
    ) : step.id === "definitions" ? (
      <VariablesSketch plan={plan} />
    ) : step.id === "analysis" ? (
      <AnalysisSketch plan={plan} />
    ) : null;

  return (
    <div>
      {readOnly && (
        <div className="mb-6 flex items-center gap-2 border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <LockIcon />
          {readOnlyReason || "You are viewing this plan in read-only mode."}
        </div>
      )}

      {/* Title + save state */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3 border-b border-slate-300 pb-4">
        <div className="min-w-0 flex-1">
          <p className="eyebrow mb-1">Research plan</p>
          <input
            value={data.title}
            onChange={(e) => {
              setData((p) => ({ ...p, title: e.target.value }));
              setDirty(true);
            }}
            disabled={readOnly}
            aria-label="Plan title"
            className="w-full border-b border-transparent bg-transparent font-display text-3xl font-semibold leading-tight text-slate-900 hover:border-slate-300 focus:border-brand-700 focus:outline-none disabled:hover:border-transparent"
          />
        </div>
        {!readOnly && (
          <div className="flex items-center gap-3 text-sm">
            {saving ? (
              <span className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-label text-slate-400">
                <Spinner className="border-slate-300 border-t-slate-600" />
                Saving
              </span>
            ) : dirty && planId ? (
              <span className="font-mono text-[11px] uppercase tracking-label text-slate-400">
                Unsaved
              </span>
            ) : (
              saveMsg && (
                <span className="flex items-center gap-1 font-mono text-[11px] uppercase tracking-label text-emerald-700">
                  <CheckIcon className="h-3 w-3" />
                  {saveMsg}
                </span>
              )
            )}
            {!planId && reading && (
              <span className="max-w-[16rem] text-xs leading-snug text-slate-500">
                The plan can be saved once the paper has been read.
              </span>
            )}
            {!planId && (
              <button onClick={save} disabled={saving || reading} className="btn btn-primary">
                Save &amp; get link
              </button>
            )}
          </div>
        )}
      </div>

      {!readOnly && (
        <PaperImport
          plan={withoutServerFields(data)}
          answered={progress.filled}
          saved={!!planId}
          note={importNote}
          source={data.paperSource}
          unchecked={unchecked}
          onImported={applyImport}
          onUndo={undoImport}
          onDismiss={() => {
            importSnapshot.current = null;
            setImportNote(null);
          }}
          onCheckAll={checkAllFromPaper}
          onGoToUnchecked={goToUnchecked}
          onBusyChange={onReadingChange}
        />
      )}

      {/* The route: each section is a stop, joined by the road travelled so far */}
      <JourneyRoute
        stops={stops}
        current={current}
        onGo={setCurrent}
        answered={progress.filled}
        questions={progress.total}
        pct={progress.pct}
        arrived={!!output}
      />
      {/* Tells screen-reader users where they have arrived when the section changes. */}
      <div role="status" className="sr-only">
        {isReview
          ? REVIEW_STEP.title
          : `Section ${current + 1} of ${STEPS.length}: ${step!.title}`}
      </div>

      {isReview ? (
        <ReviewPanel
          data={data}
          summary={output}
          status={status}
          error={finalizeError}
          protocol={protocol}
          protocolStatus={protocolStatus}
          protocolError={protocolError}
          readOnly={readOnly}
          unchecked={unchecked}
          onGoToUnchecked={goToUnchecked}
          onFinalize={finalize}
          onProtocol={generateProtocol}
          onJump={setCurrent}
        />
      ) : (
        <div className={`${stage.theme} space-y-5`}>
          <StageBanner
            key={step!.id}
            stage={stage}
            eyebrow={`Section ${String(current + 1).padStart(2, "0")} / ${String(STEPS.length).padStart(2, "0")}`}
            title={step!.title}
            blurb={step!.blurb}
            action={
              !readOnly && (
                <button
                  onClick={() => toggleSkipStep(step!.id)}
                  className="btn btn-secondary btn-xs shrink-0"
                >
                  {skipped ? "Restore section" : "Skip this section"}
                </button>
              )
            }
          />

          {step!.id === "sampleSize" && !skipped && <SampleStrip plan={plan} />}

          <div
            className={
              sketch
                ? "grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_24rem]"
                : ""
            }
          >
          {sketch && (
            <div className="lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto">
              <SketchPanel
                key={step!.id}
                stage={stageFor(step!.id, plan.ctx.family)}
                open={sketchOpen}
                onToggle={() => setSketchOpen((o) => !o)}
              >
                {sketch}
              </SketchPanel>
            </div>
          )}

          <div className="card min-w-0 p-0 lg:col-start-1 lg:row-start-1">
            {skipped ? (
              <div className="px-6 py-10 text-center">
                <p className="font-display text-lg text-slate-700">
                  This section is skipped.
                </p>
                <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">
                  Its questions are left out of your plan and out of the AI
                  review — the review is told you left them out on purpose.
                </p>
                {!readOnly && (
                  <button
                    onClick={() => toggleSkipStep(step!.id)}
                    className="btn btn-secondary mt-5"
                  >
                    Put this section back
                  </button>
                )}
              </div>
            ) : (
              <>
                {step!.id === "sampleSize" && (
                  <>
                    <PaperCalcNote
                      items={calcFromPaper}
                      source={data.paperCalc?.source ?? data.paperSource}
                      paperTarget={
                        data.paperMarks?.["sampleSize:targetN"] === "paper" &&
                        hasValue(data.answers.sampleSize?.targetN) &&
                        !isFieldRemoved(data, "sampleSize", "targetN")
                      }
                      readOnly={readOnly}
                      onDismiss={dismissCalcNote}
                    />
                    <SampleSizePlanner
                      data={data}
                      readOnly={readOnly}
                      onCalcChange={setCalc}
                      onFeasibilityChange={setFeasibility}
                      onUsePlanned={
                        isFieldRemoved(data, "sampleSize", "targetN")
                          ? undefined
                          : (text) => editField("sampleSize", "targetN", text)
                      }
                    />
                    <div className="px-6 pt-6">
                      <h3 className="font-display text-lg font-semibold text-slate-900">
                        Your decision, in your own words
                      </h3>
                      <p className="mt-0.5 max-w-2xl text-sm leading-relaxed text-slate-600">
                        The calculation gives a number. Say here what you will
                        actually aim for, and where your assumptions come from.
                      </p>
                    </div>
                  </>
                )}

                {!readOnly && (
                  <div
                    className={`flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-6 py-3 ${
                      step!.id === "sampleSize" ? "mt-4 border-t" : ""
                    }`}
                  >
                    <p className="text-xs text-slate-500">
                      Every question is optional. Draft one with AI, remove it, or
                      add your own.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {draftedCount > 0 && (
                        <button
                          onClick={() => checkSection(step!.id)}
                          className="btn btn-quiet btn-xs"
                        >
                          <CheckIcon className="h-3 w-3" />
                          {draftedCount === 1
                            ? "Mark the draft as checked"
                            : `Mark all ${draftedCount} drafts as checked`}
                        </button>
                      )}
                      <button
                        onClick={() => draftSection(step!.id)}
                        disabled={
                          drafting.has(`${step!.id}:*`) || pendingCount === 0
                        }
                        className="btn btn-secondary btn-xs shrink-0"
                      >
                        {drafting.has(`${step!.id}:*`) ? (
                          <>
                            <Spinner className="border-slate-300 border-t-slate-700" />
                            Drafting…
                          </>
                        ) : (
                          <>
                            <DraftIcon />
                            Draft the {pendingCount} unanswered
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {draftError && (
                  <p className="border-b border-red-200 bg-red-50 px-6 py-2.5 text-sm text-red-700">
                    {draftError}
                  </p>
                )}

                <div className="divide-y divide-slate-100">
                  {visibleFields(data, step!).map((f) => {
                    const token = `${step!.id}:${f.key}`;
                    return (
                      <FieldRow
                        key={f.key}
                        field={f}
                        value={data.answers[step!.id]?.[f.key]}
                        disabled={readOnly}
                        drafting={drafting.has(token)}
                        drafted={token in drafted}
                        basis={drafted[token]?.basis}
                        onChange={(v) => editField(step!.id, f.key, v)}
                        onDraft={() => draftField(step!.id, f)}
                        onAccept={() => clearMark(token)}
                        onUndo={() => undoDraft(step!.id, f.key)}
                        onRemove={
                          f.key.startsWith("custom:")
                            ? () => deleteCustomField(step!.id, f.key)
                            : () => removeField(step!.id, f.key)
                        }
                        removeLabel={
                          f.key.startsWith("custom:") ? "Delete" : "Remove"
                        }
                      />
                    );
                  })}
                </div>

                {removedFields.length > 0 && (
                  <div className="border-t border-dashed border-slate-300 bg-slate-50 px-6 py-4">
                    <p className="eyebrow mb-2">
                      Removed from this plan · {removedFields.length}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {removedFields.map((f) => (
                        <span
                          key={f.key}
                          className="chip border-slate-300 bg-white text-slate-500"
                        >
                          <span className="line-through">{f.label}</span>
                          {!readOnly && (
                            <button
                              onClick={() => restoreField(step!.id, f.key)}
                              className="ml-1 font-semibold text-brand-700 hover:text-citron-700"
                            >
                              restore
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {!readOnly && (
                  <AddQuestion
                    onAdd={(label, type) => addCustomField(step!.id, label, type)}
                  />
                )}
              </>
            )}

            <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-6 py-4">
              <button
                onClick={() => go(-1)}
                disabled={current === 0}
                className="btn btn-secondary"
              >
                ← Previous
              </button>
              <button
                onClick={() => go(1)}
                className={
                  current === STEPS.length - 1
                    ? "btn btn-primary"
                    : "btn btn-secondary"
                }
              >
                {current === STEPS.length - 1 ? "Review & finalize →" : "Next →"}
              </button>
            </div>
          </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── One question ───────────────────────────────────────────────────────────

function FieldRow({
  field,
  value,
  disabled,
  drafting,
  drafted,
  basis,
  onChange,
  onDraft,
  onAccept,
  onUndo,
  onRemove,
  removeLabel,
}: {
  field: FieldDef;
  value: FieldValue | undefined;
  disabled: boolean;
  drafting: boolean;
  drafted: boolean;
  basis?: AnswerBasis;
  onChange: (v: FieldValue) => void;
  onDraft: () => void;
  onAccept: () => void;
  onUndo: () => void;
  onRemove: () => void;
  removeLabel: string;
}) {
  const id = `f-${field.key.replace(/[^a-z0-9]/gi, "")}`;
  return (
    <div
      className={`group relative px-6 py-4 transition ${
        drafted ? "bg-citron-50" : ""
      }`}
    >
      {drafted && (
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 w-[3px] bg-citron-400"
        />
      )}
      <div className="mb-1.5 flex items-start justify-between gap-3">
        <label
          id={`${id}-label`}
          htmlFor={field.type === "multiselect" ? undefined : id}
          className="field-label"
        >
          {field.label}
        </label>
        {!disabled && (
          <div className="flex shrink-0 items-center gap-1 opacity-70 transition sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
            <button
              type="button"
              onClick={onDraft}
              disabled={drafting}
              title="Let the AI draft this answer"
              className="btn btn-quiet btn-xs"
            >
              {drafting ? (
                <Spinner className="border-slate-300 border-t-slate-600" />
              ) : (
                <DraftIcon />
              )}
              Draft
            </button>
            <button
              type="button"
              onClick={onRemove}
              title={`${removeLabel} this question from your plan`}
              className="btn btn-quiet btn-xs hover:text-red-700"
            >
              <CrossIcon />
              {removeLabel}
            </button>
          </div>
        )}
      </div>

      {field.help && (
        <p className="mb-1.5 text-xs text-slate-500">{field.help}</p>
      )}

      <FieldInput
        id={id}
        field={field}
        value={value}
        disabled={disabled || drafting}
        onChange={onChange}
      />

      {drafted && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {basis === "suggested" ? (
            <span className="chip border-slate-300 bg-white text-slate-700">
              Not in the paper — suggested
            </span>
          ) : (
            <span className="chip border-citron-400 bg-citron-200 text-citron-900">
              {basis === "paper" ? "From the paper" : "AI draft"} —{" "}
              {disabled ? "not checked yet" : "check it"}
            </span>
          )}
          {!disabled && (
            <>
              <button
                onClick={onAccept}
                aria-label={`Looks right: ${field.label}`}
                className="btn btn-quiet btn-xs"
              >
                Looks right
              </button>
              <button
                onClick={onUndo}
                aria-label={`Undo: ${field.label}`}
                className="btn btn-quiet btn-xs"
              >
                <UndoIcon />
                Undo
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function FieldInput({
  id,
  field,
  value,
  disabled,
  onChange,
}: {
  id: string;
  field: FieldDef;
  value: FieldValue | undefined;
  disabled: boolean;
  onChange: (v: FieldValue) => void;
}) {
  if (field.type === "select") {
    const current = typeof value === "string" ? value : "";
    const options = field.options ?? [];
    // An answer chosen earlier that this design no longer offers stays visible,
    // so what is stored is always what is shown.
    const stale = current !== "" && !options.includes(current);
    return (
      <select
        id={id}
        value={current}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="field"
      >
        <option value="">— Select —</option>
        {stale && (
          <option value={current}>{current} (your earlier answer)</option>
        )}
        {field.optionGroups
          ? field.optionGroups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.options.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </optgroup>
            ))
          : options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
      </select>
    );
  }

  if (field.type === "multiselect") {
    const selected = Array.isArray(value) ? value : [];
    const offered = field.options ?? [];
    const toggle = (opt: string) =>
      onChange(
        selected.includes(opt)
          ? selected.filter((s) => s !== opt)
          : [...selected, opt],
      );
    return (
      <div
        id={id}
        role="group"
        aria-labelledby={`${id}-label`}
        className="flex flex-wrap gap-1.5"
      >
        {[...offered, ...selected.filter((s) => !offered.includes(s))].map((o) => {
          const on = selected.includes(o);
          return (
            <button
              key={o}
              type="button"
              disabled={disabled}
              aria-pressed={on}
              onClick={() => toggle(o)}
              className={`rounded-sm border px-2.5 py-1 text-xs transition disabled:opacity-60 ${
                on
                  ? "border-brand-700 bg-brand-700 text-white"
                  : "border-slate-300 bg-white text-slate-600 hover:border-brand-700 hover:text-brand-800"
              }`}
            >
              {on && <span className="mr-1 text-citron-300">✓</span>}
              {o}
            </button>
          );
        })}
      </div>
    );
  }

  if (field.type === "textarea") {
    return (
      <textarea
        id={id}
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onChange(e.target.value)}
        placeholder={field.placeholder}
        rows={field.rows || 2}
        disabled={disabled}
        className="field"
      />
    );
  }

  return (
    <input
      id={id}
      type="text"
      value={typeof value === "string" ? value : ""}
      onChange={(e) => onChange(e.target.value)}
      placeholder={field.placeholder}
      disabled={disabled}
      className="field"
    />
  );
}

// ── Adding your own question ───────────────────────────────────────────────

function AddQuestion({
  onAdd,
}: {
  onAdd: (label: string, type: CustomFieldDef["type"]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [type, setType] = useState<CustomFieldDef["type"]>("textarea");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = label.trim();
    if (!trimmed) return;
    onAdd(trimmed.slice(0, 160), type);
    setLabel("");
    setOpen(false);
  }

  if (!open) {
    return (
      <div className="border-t border-dashed border-slate-300 px-6 py-3">
        <button
          onClick={() => setOpen(true)}
          className="btn btn-quiet btn-xs text-slate-500"
        >
          <PlusIcon />
          Add your own question to this section
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={submit}
      className="border-t border-dashed border-slate-300 bg-slate-50 px-6 py-4"
    >
      <label className="field-label" htmlFor="custom-question">
        Your question
      </label>
      <input
        id="custom-question"
        autoFocus
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        placeholder="e.g. How will participants be reimbursed?"
        className="field mt-1.5"
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="eyebrow">Answer as</span>
        {(["text", "textarea"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setType(t)}
            className={`rounded-sm border px-2.5 py-1 text-xs transition ${
              type === t
                ? "border-brand-700 bg-brand-700 text-white"
                : "border-slate-300 bg-white text-slate-600 hover:border-brand-700"
            }`}
          >
            {t === "text" ? "Short answer" : "Paragraph"}
          </button>
        ))}
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="btn btn-secondary btn-xs"
        >
          Cancel
        </button>
        <button type="submit" disabled={!label.trim()} className="btn btn-primary btn-xs">
          Add question
        </button>
      </div>
    </form>
  );
}

// ── Review, AI review, and protocol ────────────────────────────────────────

function ReviewPanel({
  data,
  summary,
  status,
  error,
  protocol,
  protocolStatus,
  protocolError,
  readOnly,
  unchecked,
  onGoToUnchecked,
  onFinalize,
  onProtocol,
  onJump,
}: {
  data: PlanData;
  summary: string;
  status: FinalizeStatus;
  error: string;
  protocol: string;
  protocolStatus: FinalizeStatus;
  protocolError: string;
  readOnly: boolean;
  /** What came from a paper and has not been checked yet. */
  unchecked: Unchecked;
  onGoToUnchecked: () => void;
  onFinalize: () => void;
  onProtocol: () => void;
  onJump: (index: number) => void;
}) {
  const processing = status === "processing";
  const writing = protocolStatus === "processing";
  const toCheck = describeUnchecked(unchecked);

  const plan = useMemo(() => readPlan(data), [data]);
  const progress = useMemo(() => planProgress(data), [data]);
  const design = plan.ctx.design;
  const sections = useMemo(() => protocolSectionTitles(data), [data]);
  // Whether the plan has moved on since each document was written. Documents
  // written before SciPlan kept track of this are left alone.
  const reviewStale = useMemo(
    () => !!summary && !!data.reviewOf && data.reviewOf !== planFingerprint(data),
    [data, summary],
  );
  const protocolStale = useMemo(
    () =>
      !!protocol &&
      !!data.protocolOf &&
      data.protocolOf !== protocolFingerprint(data, summary),
    [data, protocol, summary],
  );

  return (
    <div className="stage-review space-y-5">
      <StageBanner
        stage={stageOf(REVIEW_STEP.id)}
        eyebrow="Final stop"
        title={REVIEW_STEP.title}
        blurb={REVIEW_STEP.blurb}
      />
      <Arrival
        answered={progress.filled}
        questions={progress.total}
        hasReview={!!summary}
        reviewStatus={status}
        reviewStale={reviewStale}
        hasProtocol={!!protocol}
        protocolStatus={protocolStatus}
        protocolStale={protocolStale}
      />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_24rem]">
      {/* What will be sent: the route so far, one line per section */}
      <aside
        aria-label="What the AI will see"
        className="card lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto"
      >
        <p className="eyebrow border-b border-slate-200 px-4 py-2.5">
          What the AI will see
        </p>
        <Itinerary plan={plan} onJump={onJump} />
      </aside>

      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
      {readOnly && unchecked.total > 0 && (
        <p className="mb-4 border border-citron-400 bg-citron-50 px-4 py-3 text-sm leading-relaxed text-slate-700">
          <span className="font-medium text-slate-900">
            {toCheck.what.charAt(0).toUpperCase() + toCheck.what.slice(1)} taken from a paper{" "}
            {toCheck.plural ? "have" : "has"} not been checked yet.
          </span>{" "}
          They are marked in the sections.
        </p>
      )}
      {!readOnly && unchecked.total > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border border-citron-400 bg-citron-50 px-4 py-3">
          <p className="min-w-0 max-w-2xl text-sm leading-relaxed text-slate-700">
            <span className="font-medium text-slate-900">
              {toCheck.what.charAt(0).toUpperCase() + toCheck.what.slice(1)} from the paper{" "}
              {toCheck.plural ? "have" : "has"} not been checked.
            </span>{" "}
            The review and the protocol take every answer as your decision, so make sure each
            one describes your study and not the paper&rsquo;s.
          </p>
          <button onClick={onGoToUnchecked} className="btn btn-secondary btn-xs shrink-0">
            Go to the first
          </button>
        </div>
      )}
      {!readOnly && (
        <button
          onClick={onFinalize}
          disabled={processing}
          className="btn btn-primary"
        >
          {processing && <Spinner className="border-white/40 border-t-white" />}
          {processing
            ? "Reviewing in the background…"
            : summary
              ? "Re-run AI review"
              : "Submit for AI review & finalize"}
        </button>
      )}

      {processing && (
        <p className="mt-3 border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Your plan is being finalized. This runs in the background — you can
          leave this page and it will appear in <strong>My plans</strong> when
          it&apos;s ready. This page updates itself too.
        </p>
      )}

      {status === "error" && (
        <p className="mt-3 border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error || "The AI review failed. Please try again."}
        </p>
      )}

      {reviewStale && !processing && (
        <p
          role="status"
          className="mt-3 border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          {readOnly
            ? "This plan was changed after the review below was written, so the review may not match it."
            : "You have changed the plan since this review was written. Re-run the review so that it, and the protocol written from it, match the plan as it is now."}
        </p>
      )}

      {summary ? (
        <DocumentCard
          title="Finalized study"
          stamp={data.finalizedAt}
          filename={fileBase(data.title)}
          body={summary}
          heading={data.title}
        />
      ) : (
        !processing && (
          <p className="mt-5 border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-600">
            {readOnly
              ? "No AI review has been run for this plan yet."
              : "When you submit, SciPlan sends your selected options and notes to the AI. You don\u2019t chat with it — it reviews your inputs, corrects inconsistent choices, and returns a finalized study with a summary."}
          </p>
        )
      )}

      {/* Protocol */}
      {summary && (
        <section className="mt-10 border-t border-slate-300 pt-8">
          <p className="eyebrow">After the review</p>
          <h3 className="mt-1 font-display text-xl font-semibold text-slate-900">
            Full study protocol
          </h3>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Turn the finalized study into the complete protocol document you
            would hand to a supervisor or an ethics committee.{" "}
            {design
              ? `It is laid out for ${withArticle(design.noun)}, following ${design.guideline}.`
              : "Choose a study design in the plan to get the sections that fit it."}
          </p>
          <details className="mt-3 max-w-2xl text-sm text-slate-600">
            <summary className="cursor-pointer font-medium text-brand-700 hover:text-brand-900">
              The {sections.length} sections it will contain
            </summary>
            <ol className="mt-2 space-y-1 border-l-2 border-slate-200 pl-4">
              {sections.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </details>

          {!readOnly && !writing && reviewStale && (
            <p
              role="status"
              className="mt-4 border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              The review is out of date. Re-run it before generating the
              protocol: the protocol follows the review wherever the two differ.
            </p>
          )}

          {!readOnly && (
            <button
              onClick={onProtocol}
              disabled={writing}
              className="btn btn-primary mt-4"
            >
              {writing && <Spinner className="border-white/40 border-t-white" />}
              {writing
                ? "Writing the protocol…"
                : protocol
                  ? "Regenerate protocol"
                  : "Generate the protocol"}
            </button>
          )}

          {writing && (
            <p className="mt-3 border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              The protocol is long, so it is written in the background. You can
              leave this page — it will be here when you come back.
            </p>
          )}

          {protocolStatus === "error" && (
            <p className="mt-3 border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
              {protocolError || "The protocol could not be generated."}
            </p>
          )}

          {protocolStale && !writing && !(reviewStale && !readOnly) && (
            <p
              role="status"
              className="mt-3 border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              {readOnly
                ? "The plan or its review was changed after the protocol below was written, so the protocol may not match them."
                : "The review has been redone or the plan changed since this protocol was written. Regenerate it to bring it up to date."}
            </p>
          )}

          {protocol && (
            <DocumentCard
              title="Study protocol"
              stamp={data.protocolAt}
              filename={`${fileBase(data.title)}-protocol`}
              body={protocol}
              heading={`${data.title} — study protocol`}
              printable
            />
          )}
        </section>
      )}
      </div>
      </div>
    </div>
  );
}

/** A generated document with copy / download / print actions. */
function DocumentCard({
  title,
  stamp,
  filename,
  body,
  heading,
  printable = false,
}: {
  title: string;
  stamp?: string;
  filename: string;
  body: string;
  heading: string;
  printable?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(body);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable — ignore.
    }
  }

  function download() {
    const blob = new Blob([`# ${heading}\n\n${body}`], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${filename}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className={`card mt-6 ${printable ? "print-region" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
        <div className="flex items-center gap-2">
          <span className="eyebrow text-slate-700">{title}</span>
          {stamp && (
            <span className="font-mono text-[10px] text-slate-400">
              · {new Date(stamp).toLocaleString()}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 print-hide">
          <button onClick={copy} className="btn btn-secondary btn-xs">
            {copied ? "Copied ✓" : "Copy"}
          </button>
          <button onClick={download} className="btn btn-secondary btn-xs">
            Download .md
          </button>
          {printable && (
            <button
              onClick={() => window.print()}
              className="btn btn-secondary btn-xs"
            >
              <PrinterIcon />
              Print / PDF
            </button>
          )}
        </div>
      </div>
      <div className="px-6 py-6">
        <Markdown>{body}</Markdown>
      </div>
    </div>
  );
}

function fileBase(title: string): string {
  return (
    title.replace(/[^a-z0-9]+/gi, "-").toLowerCase().replace(/^-|-$/g, "") ||
    "sciplan-study"
  );
}

// ── Icons ──────────────────────────────────────────────────────────────────

function Spinner({ className = "" }: { className?: string }) {
  return (
    <span
      className={`h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 ${className}`}
    />
  );
}

function CheckIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden>
      <path
        d="M3 8.5 6.5 12 13 4.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DraftIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5" aria-hidden>
      <path
        d="M2 14l1-3.2L10.4 3.4a1.4 1.4 0 0 1 2 0l.2.2a1.4 1.4 0 0 1 0 2L5.2 13 2 14Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M9.4 4.4 11.6 6.6" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

function CrossIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5" aria-hidden>
      <path
        d="M4 4l8 8M12 4l-8 8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5" aria-hidden>
      <path
        d="M8 3v10M3 8h10"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function UndoIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5" aria-hidden>
      <path
        d="M3 8a5 5 0 1 1 1.6 3.7M3 4.5V8h3.5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PrinterIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5" aria-hidden>
      <path
        d="M4.5 6V2.5h7V6M4.5 11.5h7v2h-7v-2Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M4.5 12H2.5V6.5h11V12h-2"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="h-4 w-4 shrink-0" aria-hidden>
      <rect
        x="3"
        y="7"
        width="10"
        height="7"
        rx="1"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
