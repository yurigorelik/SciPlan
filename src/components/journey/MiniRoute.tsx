// The journey in miniature, for a plan in a list: one stop per section in its
// stage colour — filled when every question there is answered, tinted when
// some are, empty when none — and the destination at the end, filled once the
// plan has been reviewed.

import { stageOf } from "./stages";

export type StopState = "done" | "started" | "empty" | "skipped";

export interface RouteStop {
  /** The section's id. */
  id: string;
  state: StopState;
}

const LOOK: Record<StopState, string> = {
  done: "border-step-ink bg-step-ink",
  started: "border-step-ink bg-step-soft",
  empty: "border-slate-300 bg-white",
  skipped: "border-dashed border-slate-400 bg-white",
};

export default function MiniRoute({ stops, arrived }: { stops: RouteStop[]; arrived: boolean }) {
  const counted = stops.filter((s) => s.state !== "skipped");
  const done = counted.filter((s) => s.state === "done").length;
  return (
    <span
      role="img"
      aria-label={`${done} of ${counted.length} sections complete${arrived ? ", reviewed" : ""}`}
      className="relative inline-flex shrink-0 items-center gap-[5px]"
    >
      <span aria-hidden className="absolute inset-x-1 top-1/2 border-t border-slate-300" />
      {stops.map((s) => (
        <span
          key={s.id}
          className={`${stageOf(s.id).theme} relative h-2.5 w-2.5 rounded-full border ${LOOK[s.state]}`}
        />
      ))}
      {/* The destination is a square, so it is not mistaken for one more section. */}
      <span
        className={`relative h-2.5 w-2.5 border ${
          arrived ? "border-brand-700 bg-brand-700" : "border-slate-300 bg-white"
        }`}
      />
    </span>
  );
}
