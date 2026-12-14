// The route across the top of a plan: the seven sections and the final review
// as stations joined by a road. The road is solid as far as the station the
// student is at and dashed beyond it; the ring around each station fills with
// the share of that section's questions that are answered.
//
// From tablet width the route is one row. On a phone it is two rows of four
// and the road doubles back, so the second row runs right to left — the order
// in the page (and for the keyboard and screen readers) is unchanged.

import Emblem from "./Emblem";
import { stageOf } from "./stages";

export interface RouteStop {
  id: string;
  /** The short name shown under the station. */
  short: string;
  filled: number;
  total: number;
  skipped: boolean;
  /** Answers taken from a paper that the student has not checked yet. */
  toCheck?: number;
}

/** Where each stop sits on a phone; the second row is laid right to left. */
const PLACE = [
  "",
  "",
  "",
  "",
  "max-md:col-start-4 max-md:row-start-2",
  "max-md:col-start-3 max-md:row-start-2",
  "max-md:col-start-2 max-md:row-start-2",
  "max-md:col-start-1 max-md:row-start-2",
];

/** The road into each stop from the one before. */
const LEG = [
  "",
  "-left-1/2",
  "-left-1/2",
  "-left-1/2",
  "max-md:hidden -left-1/2",
  "max-md:left-1/2 md:-left-1/2",
  "max-md:left-1/2 md:-left-1/2",
  "max-md:left-1/2 md:-left-1/2",
];

const RING = 2 * Math.PI * 19.5;

export default function JourneyRoute({
  stops,
  current,
  onGo,
  answered,
  questions,
  pct,
  arrived,
}: {
  stops: RouteStop[];
  current: number;
  onGo: (index: number) => void;
  answered: number;
  questions: number;
  pct: number;
  /** The review has been written: the last stop is reached. */
  arrived: boolean;
}) {
  const last = stops.length - 1;
  return (
    <nav aria-label="Sections of the plan" className="mb-6">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="eyebrow">
          Your route · stop {current + 1} of {stops.length}
        </p>
        <div className="flex items-center gap-2.5">
          <div className="h-2 w-24 border border-slate-300 bg-white p-px sm:w-40">
            <div
              className="h-full bg-citron-300 transition-all duration-500 motion-reduce:transition-none"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="font-mono text-[10px] uppercase tracking-label text-slate-500">
            {answered}/{questions} answered
          </span>
        </div>
      </div>

      <ol className="grid auto-rows-fr grid-cols-4 gap-y-2 md:grid-cols-8">
        {stops.map((s, i) => {
          const stage = stageOf(s.id);
          const isCurrent = i === current;
          const isLast = i === last;
          const complete = isLast
            ? arrived
            : !s.skipped && s.total > 0 && s.filled === s.total;
          const share = isLast
            ? arrived
              ? 1
              : 0
            : s.skipped || !s.total
              ? 0
              : s.filled / s.total;
          const state = s.skipped
            ? "skipped"
            : isLast
              ? arrived
                ? "review written"
                : "review not yet run"
              : complete
                ? `all ${s.total} answered`
                : `${s.filled} of ${s.total} answered`;
          return (
            <li key={s.id} className={`relative ${PLACE[i] ?? ""}`}>
              {i > 0 && <Leg travelled={i <= current} dip={i % 2 === 0} className={LEG[i] ?? "-left-1/2"} />}
              {i === 4 && <Turn travelled={i <= current} />}
              <button
                type="button"
                onClick={() => onGo(i)}
                aria-current={isCurrent ? "step" : undefined}
                aria-label={`${s.short}: stop ${i + 1} of ${stops.length}, ${state}${
                  s.toCheck ? `, ${s.toCheck} from the paper to check` : ""
                }`}
                className={`${stage.theme} group relative z-10 flex w-full flex-col items-center px-0.5 pb-1 pt-1 text-center focus:outline-none`}
              >
                <span
                  aria-hidden
                  className="relative block h-11 w-11 rounded-full transition-transform duration-150 group-hover:-translate-y-0.5 group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-brand-700 motion-reduce:transition-none motion-reduce:group-hover:translate-y-0 md:h-12 md:w-12"
                >
                  <svg viewBox="0 0 48 48" className="absolute inset-0 h-full w-full">
                    {/* Hides the road under the station; citron marks "you are here". */}
                    <circle
                      cx="24"
                      cy="24"
                      r={isCurrent ? 24 : 22}
                      className={isCurrent ? "fill-citron-300" : "fill-[#f7f6f1]"}
                    />
                    {s.skipped ? (
                      <circle
                        cx="24"
                        cy="24"
                        r="17.5"
                        strokeWidth="1.5"
                        strokeDasharray="3 3"
                        className={`stroke-slate-400 ${isCurrent ? "fill-white" : "fill-[#f7f6f1]"}`}
                      />
                    ) : (
                      <>
                        <circle
                          cx="24"
                          cy="24"
                          r="19.5"
                          fill="none"
                          strokeWidth="3"
                          className={isCurrent ? "stroke-white" : "stroke-step-soft"}
                        />
                        {share > 0 && (
                          <circle
                            cx="24"
                            cy="24"
                            r="19.5"
                            fill="none"
                            strokeWidth="3"
                            strokeDasharray={`${share * RING} ${RING}`}
                            transform="rotate(-90 24 24)"
                            className="stroke-step-ink"
                          />
                        )}
                        <circle
                          cx="24"
                          cy="24"
                          r="15.5"
                          strokeWidth="1"
                          className={
                            isCurrent
                              ? "fill-step-ink stroke-step-ink"
                              : "fill-white stroke-step-mid group-hover:fill-step-wash"
                          }
                        />
                      </>
                    )}
                    {/* Something here came from a paper and is still to check. */}
                    {!!s.toCheck && !s.skipped && (
                      <circle cx="40" cy="8" r="5.5" className="fill-citron-400 stroke-[#f7f6f1]" strokeWidth="2" />
                    )}
                    {complete && (
                      <g>
                        <circle cx="39" cy="39" r="7.5" className="fill-brand-700 stroke-[#f7f6f1]" strokeWidth="2" />
                        <path
                          d="M35.6 39.2l2.3 2.3 4.4-4.6"
                          fill="none"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="stroke-white"
                        />
                      </g>
                    )}
                  </svg>
                  <Emblem
                    id={stage.id}
                    className={`absolute inset-0 m-auto h-[18px] w-[18px] md:h-5 md:w-5 ${
                      s.skipped
                        ? "text-slate-400"
                        : isCurrent
                          ? stage.id === "review"
                            ? "text-citron-300"
                            : "text-white"
                          : "text-step-deep"
                    }`}
                  />
                </span>
                <span
                  aria-hidden
                  className={`mt-1 hidden font-mono text-[10px] leading-none tracking-label md:block ${
                    isCurrent ? "text-slate-700" : "text-slate-400"
                  }`}
                >
                  {isLast ? "FIN" : String(i + 1).padStart(2, "0")}
                </span>
                <span
                  className={`mt-1 block max-w-full whitespace-nowrap px-1 text-[11px] leading-tight sm:text-xs md:text-[13px] ${
                    isCurrent
                      ? "bg-citron-200 font-semibold text-slate-900"
                      : s.skipped
                        ? "font-medium text-slate-400 line-through"
                        : "font-medium text-slate-700 group-hover:text-slate-900"
                  }`}
                >
                  {s.short}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** One stretch of road, drawn from the centre of the stop before to this one. */
function Leg({
  travelled,
  dip,
  className,
}: {
  travelled: boolean;
  dip: boolean;
  className: string;
}) {
  const y = dip ? 19 : 5;
  const d = `M0 12 C 22 12, 28 ${y}, 50 ${y} S 78 12, 100 12`;
  return (
    <svg
      aria-hidden
      viewBox="0 0 100 24"
      preserveAspectRatio="none"
      className={`pointer-events-none absolute top-[14px] h-6 w-full md:top-4 ${className}`}
    >
      <Road d={d} travelled={travelled} />
    </svg>
  );
}

/** On a phone, the bend that takes the road from the first row to the second. */
function Turn({ travelled }: { travelled: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 20 100"
      preserveAspectRatio="none"
      className="pointer-events-none absolute md:hidden"
      style={{
        left: "calc(50% + 14px)",
        width: "calc(50% - 15px)",
        bottom: "calc(100% - 26px)",
        height: "calc(100% + 0.5rem)",
      }}
    >
      <Road d="M0 1 C 25 1, 25 99, 0 99" travelled={travelled} />
    </svg>
  );
}

function Road({ d, travelled }: { d: string; travelled: boolean }) {
  return travelled ? (
    <>
      <path d={d} fill="none" strokeWidth="7" strokeLinecap="round" vectorEffect="non-scaling-stroke" className="stroke-citron-300" />
      <path d={d} fill="none" strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" className="stroke-brand-700" />
    </>
  ) : (
    <path
      d={d}
      fill="none"
      strokeWidth="1.5"
      strokeDasharray="5 4"
      strokeLinecap="round"
      vectorEffect="non-scaling-stroke"
      className="stroke-slate-400"
    />
  );
}
