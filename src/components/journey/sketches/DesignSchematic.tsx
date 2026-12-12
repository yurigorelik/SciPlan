"use client";

// A line drawing of each study design, for the blueprint sheet on the Design
// stage: who is compared with whom, in which direction time runs, and where
// the outcome is measured. Throughout, the group the study is about is drawn
// solid and the group it is compared with in outline.
//
// These are diagrams of the design, not of anyone's data. Where points or
// counts are drawn (a time series, a scatter of regions) they only show the
// shape of the idea.

import { createContext, useContext, useId, type ReactNode } from "react";
import type { DesignInfo } from "@/lib/designs";
import type { PlanReader } from "@/lib/journey";

const SW = 1.25;
const Head = createContext("");

// ───────────────────────── parts ─────────────────────────

function Txt({
  x,
  y,
  children,
  anchor = "middle",
  dark = false,
  dim = false,
  size = 8.5,
}: {
  x: number;
  y: number;
  children: ReactNode;
  anchor?: "start" | "middle" | "end";
  /** On a solid shape. */
  dark?: boolean;
  /** A note rather than a name. */
  dim?: boolean;
  size?: number;
}) {
  return (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      fontSize={size}
      letterSpacing="0.5"
      className={`font-mono uppercase ${dark ? "fill-step-deep" : dim ? "fill-white/75" : "fill-white"}`}
    >
      {children}
    </text>
  );
}

function Box({
  x,
  y,
  w,
  h,
  lines,
  solid = false,
  dashed = false,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
  solid?: boolean;
  dashed?: boolean;
}) {
  const first = y + h / 2 - ((lines.length - 1) * 10) / 2 + 3;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx="2"
        fill={solid ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth={SW}
        strokeDasharray={dashed ? "4 3" : undefined}
      />
      {lines.map((line, i) => (
        <Txt key={i} x={x + w / 2} y={first + i * 10} dark={solid}>
          {line}
        </Txt>
      ))}
    </g>
  );
}

function Arrow({ d, dashed = false, both = false }: { d: string; dashed?: boolean; both?: boolean }) {
  const head = useContext(Head);
  return (
    <path
      d={d}
      fill="none"
      stroke="currentColor"
      strokeWidth={SW}
      strokeDasharray={dashed ? "4 3" : undefined}
      markerEnd={`url(#${head})`}
      markerStart={both ? `url(#${head})` : undefined}
    />
  );
}

function Line({ d, dashed = false }: { d: string; dashed?: boolean }) {
  return (
    <path d={d} fill="none" stroke="currentColor" strokeWidth={SW} strokeDasharray={dashed ? "4 3" : undefined} />
  );
}

/** "Compare": a two-headed arrow between two things, with the word set into it. */
function Compare({ x, y1, y2, label = "compare" }: { x: number; y1: number; y2: number; label?: string }) {
  const mid = (y1 + y2) / 2;
  return (
    <g>
      <Arrow d={`M${x} ${mid - 8} V${y1 + 2}`} />
      <Arrow d={`M${x} ${mid + 8} V${y2 - 2}`} />
      <Txt x={x} y={mid + 3} dim>
        {label}
      </Txt>
    </g>
  );
}

/** The direction of time, with a mark for today. */
function Axis({ y, today, note }: { y: number; today?: number; note?: string }) {
  return (
    <g>
      <Arrow d={`M8 ${y} H312`} />
      {today !== undefined && (
        <>
          <Line d={`M${today} ${y - 5} V${y + 5}`} />
          <Txt x={today} y={y + 15} anchor={today < 60 ? "start" : today > 260 ? "end" : "middle"}>
            today
          </Txt>
        </>
      )}
      {note && (
        <Txt x={160} y={y + 15} dim>
          {note}
        </Txt>
      )}
    </g>
  );
}

/**
 * The point of allocation: "R" when it is random, a plain fork when it is not.
 * The label sits under it, or under and to the left where a branch passes close.
 */
function Allocate({ x, y, random, left = false }: { x: number; y: number; random: boolean; left?: boolean }) {
  const lx = left ? x + 9 : x;
  const ly = left ? y + 30 : y + 27;
  const anchor = left ? "end" : "middle";
  return random ? (
    <g>
      <circle cx={x} cy={y} r="13" fill="currentColor" />
      <Txt x={x} y={y + 4} dark size={12}>
        R
      </Txt>
      <Txt x={lx} y={ly} anchor={anchor} dim>
        random
      </Txt>
    </g>
  ) : (
    <g>
      <path
        d={`M${x} ${y - 13} L${x + 13} ${y} L${x} ${y + 13} L${x - 13} ${y} Z`}
        fill="none"
        stroke="currentColor"
        strokeWidth={SW}
        strokeDasharray="3 2.5"
      />
      <Txt x={lx} y={ly} anchor={anchor} dim>
        not
      </Txt>
      <Txt x={lx} y={ly + 9} anchor={anchor} dim>
        random
      </Txt>
    </g>
  );
}

/** A cluster: a ring with a few people in it. */
function Cluster({ x, y, solid = false }: { x: number; y: number; solid?: boolean }) {
  const dot = solid ? "fill-step-deep" : "fill-white";
  return (
    <g>
      <circle cx={x} cy={y} r="11" fill={solid ? "currentColor" : "none"} stroke="currentColor" strokeWidth={SW} />
      <circle cx={x - 4} cy={y + 3} r="1.8" className={dot} />
      <circle cx={x + 4} cy={y + 3} r="1.8" className={dot} />
      <circle cx={x} cy={y - 4} r="1.8" className={dot} />
    </g>
  );
}

const COMPARATORS: Record<string, string> = {
  "Placebo or sham": "placebo / sham",
  "Usual care / standard of care": "usual care",
  "Active comparator (another treatment)": "active comparator",
  "No intervention or waiting list": "no intervention",
  "A different dose or intensity of the same intervention": "different dose",
  "Historical or external controls": "historical controls",
};

const BLINDING: Record<string, string> = {
  "Double-blind": "double-blind",
  "Single-blind": "single-blind",
  "Blinded outcome assessment only": "blinded assessment",
  "Open-label (no blinding)": "open-label",
};

// ───────────────────────── the drawings ─────────────────────────

type Drawing = { height: number; body: ReactNode };

function draw(info: DesignInfo, plan: PlanReader): Drawing {
  const A = info.names.idx;
  const B = info.names.ref;
  const design = (key: string) => plan.text("design", key);

  switch (info.family) {
    case "parallel": {
      if (info.label.startsWith("Factorial")) {
        return {
          height: 172,
          body: (
            <>
              <Box x={8} y={62} w={62} h={44} lines={["Eligible", "people"]} />
              <Arrow d="M70 84 H91" />
              <Allocate x={106} y={84} random />
              <Arrow d="M119 84 H146" />
              <Box x={150} y={24} w={78} h={56} lines={["A + B"]} solid />
              <Box x={232} y={24} w={78} h={56} lines={["A only"]} />
              <Box x={150} y={84} w={78} h={56} lines={["B only"]} />
              <Box x={232} y={84} w={78} h={56} lines={["Neither"]} dashed />
              <Txt x={230} y={156} dim>
                two questions, one trial
              </Txt>
            </>
          ),
        };
      }
      const comparator = COMPARATORS[design("comparatorType")] ?? "";
      const blinding = info.randomized ? (BLINDING[design("blinding")] ?? "") : "";
      return {
        height: 178,
        body: (
          <>
            {blinding && (
              <Txt x={312} y={11} anchor="end" dim>
                {blinding}
              </Txt>
            )}
            <Box x={8} y={62} w={62} h={44} lines={["Eligible", "people"]} />
            <Arrow d="M70 84 H91" />
            <Allocate x={106} y={84} random={info.randomized} />
            <Arrow d="M118 78 C 134 70, 130 40, 146 40" />
            <Arrow d="M118 90 C 134 98, 130 128, 146 128" />
            <Box x={150} y={24} w={86} h={32} lines={[A]} solid />
            <Box x={150} y={112} w={86} h={32} lines={comparator ? [B, comparator] : [B]} />
            <Arrow d="M236 40 H260" />
            <Arrow d="M236 128 H260" />
            <Box x={264} y={28} w={48} h={24} lines={["Outcome"]} />
            <Box x={264} y={116} w={48} h={24} lines={["Outcome"]} />
            <Compare x={288} y1={52} y2={116} />
            <Axis y={160} note="followed forward in time" />
          </>
        ),
      };
    }

    case "crossover":
      return {
        height: 172,
        body: (
          <>
            <Txt x={210} y={11} dim>
              everyone receives both
            </Txt>
            <Box x={6} y={62} w={50} h={44} lines={["Eligible", "people"]} />
            <Arrow d="M56 84 H63" />
            <Allocate x={78} y={84} random left />
            <Arrow d="M88 76 C 98 66, 96 40, 104 40" />
            <Arrow d="M88 92 C 98 102, 96 128, 104 128" />
            <Box x={108} y={26} w={72} h={28} lines={[A]} solid />
            <Box x={240} y={26} w={72} h={28} lines={[B]} />
            <Box x={108} y={114} w={72} h={28} lines={[B]} />
            <Box x={240} y={114} w={72} h={28} lines={[A]} solid />
            <rect x="188" y="20" width="44" height="128" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2 3" />
            <Arrow d="M180 40 H236" />
            <Arrow d="M180 128 H236" />
            <Txt x={210} y={87} dim>
              washout
            </Txt>
            <Txt x={144} y={164} dim>
              period 1
            </Txt>
            <Txt x={276} y={164} dim>
              period 2
            </Txt>
          </>
        ),
      };

    case "cluster":
      return {
        height: 176,
        body: (
          <>
            <Txt x={38} y={24} dim>
              clusters
            </Txt>
            {[0, 1, 2].map((r) =>
              [0, 1].map((c) => <Cluster key={`${r}${c}`} x={24 + c * 28} y={50 + r * 30} />),
            )}
            <Arrow d="M70 80 H89" />
            <Allocate x={104} y={80} random />
            <Arrow d="M116 74 C 130 66, 128 44, 142 44" />
            <Arrow d="M116 86 C 130 94, 128 132, 142 132" />
            <Txt x={190} y={22}>
              {A}
            </Txt>
            {[0, 1, 2].map((i) => (
              <Cluster key={i} x={160 + i * 30} y={44} solid />
            ))}
            {[0, 1, 2].map((i) => (
              <Cluster key={i} x={160 + i * 30} y={132} />
            ))}
            <Txt x={190} y={160}>
              {B}
            </Txt>
            <Arrow d="M236 44 H256" />
            <Arrow d="M236 132 H256" />
            <Box x={260} y={32} w={52} h={24} lines={["Outcome"]} />
            <Box x={260} y={120} w={52} h={24} lines={["Outcome"]} />
            <Compare x={286} y1={56} y2={120} />
            <Txt x={8} y={170} anchor="start" dim>
              whole clusters allocated
            </Txt>
          </>
        ),
      };

    case "steppedWedge":
      return {
        height: 172,
        body: (
          <>
            <Txt x={190} y={14} dim>
              time periods →
            </Txt>
            {[0, 1, 2, 3].map((r) => (
              <g key={r}>
                <Txt x={70} y={40 + r * 26} anchor="end">
                  {`group ${r + 1}`}
                </Txt>
                {[0, 1, 2, 3, 4].map((c) => (
                  <rect
                    key={c}
                    x={80 + c * 44}
                    y={25 + r * 26}
                    width="40"
                    height="22"
                    rx="1.5"
                    fill={c > r ? "currentColor" : "none"}
                    stroke="currentColor"
                    strokeWidth={SW}
                  />
                ))}
              </g>
            ))}
            <rect x="80" y="140" width="12" height="10" rx="1.5" fill="currentColor" />
            <Txt x={97} y={149} anchor="start">
              {A}
            </Txt>
            <rect x="190" y="140" width="12" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth={SW} />
            <Txt x={207} y={149} anchor="start">
              {B}
            </Txt>
            <Txt x={190} y={166} dim>
              order of switching is randomized
            </Txt>
          </>
        ),
      };

    case "singleArm":
      return {
        height: 156,
        body: (
          <>
            <Txt x={160} y={18} dim>
              one group — no concurrent control
            </Txt>
            <Box x={8} y={44} w={62} h={44} lines={["Eligible", "people"]} />
            <Arrow d="M70 66 H98" />
            <Box x={102} y={48} w={92} h={36} lines={[A]} solid />
            <Arrow d="M194 66 H222" />
            <Box x={226} y={48} w={86} h={36} lines={["Outcome"]} />
            <Compare x={269} y1={84} y2={120} />
            <Box x={226} y={120} w={86} h={28} lines={["Benchmark"]} dashed />
            <Txt x={220} y={138} anchor="end" dim>
              a rate set in advance
            </Txt>
          </>
        ),
      };

    case "beforeAfter":
      return {
        height: 150,
        body: (
          <>
            <Txt x={160} y={18} dim>
              one group, no separate control
            </Txt>
            <Box x={14} y={40} w={76} h={40} lines={["Measure", "before"]} />
            <Arrow d="M90 60 H118" />
            <Box x={122} y={40} w={76} h={40} lines={[A]} solid />
            <Arrow d="M198 60 H226" />
            <Box x={230} y={40} w={76} h={40} lines={["Measure", "after"]} />
            <Arrow d="M52 84 C 52 124, 268 124, 268 84" dashed both />
            <Txt x={160} y={136}>
              compare within the same people
            </Txt>
          </>
        ),
      };

    case "timeSeries": {
      const before = [102, 98, 101, 97, 99, 95, 97, 94];
      const after = [77, 73, 75, 69, 70, 65, 66, 61];
      return {
        height: 172,
        body: (
          <>
            <Line d="M30 22 V140 H308" />
            <Txt x={34} y={18} anchor="start" dim>
              outcome
            </Txt>
            <Line d="M140 16 V140" dashed />
            <Txt x={146} y={24} anchor="start">
              change introduced
            </Txt>
            <Line d="M44 101 L128 95" />
            <Line d="M140 94 L290 84" dashed />
            <Txt x={300} y={105} anchor="end" dim>
              expected without it
            </Txt>
            <Line d="M152 76 L290 61" />
            {before.map((y, i) => (
              <circle key={i} cx={44 + i * 12} cy={y} r="2.6" stroke="currentColor" strokeWidth={SW} className="fill-step-deep" />
            ))}
            {after.map((y, i) => (
              <circle key={i} cx={152 + i * 19.5} cy={y} r="2.8" fill="currentColor" />
            ))}
            <Txt x={86} y={156}>
              before
            </Txt>
            <Txt x={222} y={156}>
              after
            </Txt>
            <Txt x={160} y={168} dim>
              repeated measurements over time
            </Txt>
          </>
        ),
      };
    }

    case "cohort": {
      const past = info.label.includes("retrospective");
      return {
        height: 182,
        body: (
          <>
            <Box x={8} y={22} w={84} h={32} lines={[A]} solid />
            <Box x={8} y={110} w={84} h={32} lines={[B]} />
            <Arrow d="M92 38 H222" />
            <Arrow d="M92 126 H222" />
            <Txt x={157} y={32} dim>
              followed over time
            </Txt>
            <Box x={226} y={24} w={86} h={28} lines={["Outcome?"]} />
            <Box x={226} y={112} w={86} h={28} lines={["Outcome?"]} />
            <Compare x={269} y1={52} y2={112} />
            <Axis y={158} today={past ? 300 : 20} note={past ? "already recorded" : "still to happen"} />
          </>
        ),
      };
    }

    case "caseControl": {
      const nested = info.label.startsWith("Nested");
      const matched = /^Individual matching/.test(design("matching"));
      return {
        height: 182,
        body: (
          <>
            {nested && (
              <>
                <rect x="2" y="4" width="316" height="146" rx="3" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2 3" />
                <Txt x={160} y={16} dim>
                  inside an existing cohort
                </Txt>
              </>
            )}
            <Box x={228} y={24} w={84} h={32} lines={[A, "have it"]} solid />
            <Box x={228} y={110} w={84} h={32} lines={[B, "do not"]} />
            <Box x={8} y={24} w={92} h={32} lines={["Exposed?"]} />
            <Box x={8} y={110} w={92} h={32} lines={["Exposed?"]} />
            <Arrow d="M228 40 H104" />
            <Arrow d="M228 126 H104" />
            <Txt x={166} y={34} dim>
              look back
            </Txt>
            <Txt x={166} y={120} dim>
              look back
            </Txt>
            <Compare x={54} y1={56} y2={110} />
            {matched && (
              <>
                <Line d="M270 58 V108" dashed />
                <Txt x={264} y={86} anchor="end" dim>
                  matched
                </Txt>
              </>
            )}
            <Axis y={160} today={300} note="start from the outcome" />
          </>
        ),
      };
    }

    case "crossSectional":
      return {
        height: 160,
        body: (
          <>
            <Txt x={80} y={14}>
              one point in time
            </Txt>
            {/* The corners of a viewfinder. */}
            <Line d="M12 34 V24 H22 M138 24 H148 V34 M148 98 V108 H138 M22 108 H12 V98" />
            {[0, 1, 2, 3].map((r) =>
              [0, 1, 2, 3, 4, 5, 6].map((c) => (
                <circle
                  key={`${r}${c}`}
                  cx={26 + c * 18}
                  cy={39 + r * 18}
                  r="3.2"
                  fill={(r * 7 + c * 3) % 5 < 2 ? "currentColor" : "none"}
                  stroke="currentColor"
                  strokeWidth={SW}
                />
              )),
            )}
            <Arrow d="M154 66 H184" />
            <Box x={188} y={30} w={124} h={28} lines={["Exposure"]} />
            <Box x={188} y={74} w={124} h={28} lines={["Outcome"]} />
            <Txt x={250} y={70} dim>
              +
            </Txt>
            <Txt x={250} y={118} dim>
              measured together
            </Txt>
            <Axis y={136} today={80} />
          </>
        ),
      };

    case "selfControlled":
      return {
        height: 150,
        body: (
          <>
            <Txt x={160} y={14} dim>
              each person is their own control
            </Txt>
            <circle cx="18" cy="58" r="5" fill="none" stroke="currentColor" strokeWidth={SW} />
            <Line d="M9 76 C 9 66, 27 66, 27 76" />
            <Arrow d="M34 68 H312" />
            <rect x="50" y="56" width="76" height="24" rx="1.5" stroke="currentColor" strokeWidth={SW} className="fill-step-deep" />
            <Txt x={88} y={96}>
              control time
            </Txt>
            <path d="M150 36 L156 48 L144 48 Z" fill="currentColor" />
            <Txt x={150} y={32}>
              exposure
            </Txt>
            <Line d="M150 48 V56" />
            <rect x="150" y="56" width="70" height="24" rx="1.5" fill="currentColor" />
            <Txt x={185} y={96}>
              risk window
            </Txt>
            <rect x="232" y="56" width="62" height="24" rx="1.5" stroke="currentColor" strokeWidth={SW} className="fill-step-deep" />
            <Line d="M100 63 l8 10 m0 -10 l-8 10" />
            <path d="M190 63 l8 10 m0 -10 l-8 10" fill="none" strokeWidth="1.6" className="stroke-step-deep" />
            <Line d="M40 122 l6 8 m0 -8 l-6 8" />
            <Txt x={52} y={129} anchor="start" dim>
              = an event
            </Txt>
            <Txt x={312} y={129} anchor="end" dim>
              compare the two rates
            </Txt>
          </>
        ),
      };

    case "ecological": {
      const level = [0.15, 0.55, 0.3, 0.75, 0.2, 0.95, 0.4, 0.65, 0.1];
      return {
        height: 168,
        body: (
          <>
            <Txt x={84} y={16}>
              regions or groups
            </Txt>
            {level.map((o, i) => (
              <rect
                key={i}
                x={22 + (i % 3) * 42}
                y={24 + Math.floor(i / 3) * 36}
                width="39"
                height="33"
                rx="1.5"
                fill="currentColor"
                fillOpacity={o}
                stroke="currentColor"
                strokeWidth={SW}
              />
            ))}
            <Arrow d="M154 76 H182" />
            <Line d="M196 24 V128 H306" />
            <Txt x={200} y={20} anchor="start" dim>
              outcome rate
            </Txt>
            <Txt x={251} y={142} dim>
              exposure level
            </Txt>
            {level.map((o, i) => (
              <circle
                key={i}
                cx={204 + o * 96}
                cy={118 - o * 74 + ((i * 37) % 17) - 8}
                r="3"
                fill="currentColor"
              />
            ))}
            <Txt x={160} y={162} dim>
              one point per region — not per person
            </Txt>
          </>
        ),
      };
    }

    case "caseSeries":
      return {
        height: 150,
        body: (
          <>
            <Txt x={160} y={16}>
              people with the condition
            </Txt>
            {[0, 1, 2, 3, 4].map((i) => {
              const x = 16 + i * 59;
              return (
                <g key={i}>
                  <rect x={x} y={28} width="50" height="62" rx="2" fill="none" stroke="currentColor" strokeWidth={SW} />
                  <circle cx={x + 25} cy={43} r="5" fill="currentColor" />
                  <Line d={`M${x + 8} 58 h34 M${x + 8} 68 h34 M${x + 8} 78 h22`} />
                </g>
              );
            })}
            <Txt x={160} y={112}>
              described one by one
            </Txt>
            <Txt x={160} y={126} dim>
              features · course · outcome
            </Txt>
            <Txt x={160} y={142} dim>
              no comparison group
            </Txt>
          </>
        ),
      };

    case "diagnostic": {
      const partial = /^(Only some|Different reference)/.test(design("verification"));
      const complete = design("verification").startsWith("Everyone");
      return {
        height: 176,
        body: (
          <>
            <Box x={6} y={62} w={64} h={44} lines={["Suspected", "patients"]} />
            <Arrow d="M70 76 C 84 68, 82 45, 96 45" />
            <Arrow d="M70 92 C 84 100, 82 127, 96 127" />
            <Box x={100} y={30} w={84} h={30} lines={["Index test"]} solid />
            <Box x={100} y={110} w={84} h={34} lines={["Reference", "standard"]} />
            <Line d="M184 45 C 200 45, 196 80, 206 82" />
            <Arrow d="M184 127 C 200 127, 196 88, 208 84" />
            <Txt x={266} y={20} dim>
              reference
            </Txt>
            <Txt x={243} y={34}>
              +
            </Txt>
            <Txt x={289} y={34}>
              −
            </Txt>
            <Txt x={213} y={64}>
              +
            </Txt>
            <Txt x={213} y={104}>
              −
            </Txt>
            <Box x={220} y={40} w={46} h={38} lines={["true +"]} solid />
            <Box x={266} y={40} w={46} h={38} lines={["false +"]} />
            <Box x={220} y={78} w={46} h={38} lines={["false −"]} />
            <Box x={266} y={78} w={46} h={38} lines={["true −"]} solid />
            <Txt x={266} y={132} dim>
              rows: index test
            </Txt>
            <Txt x={142} y={164} dim>
              {partial
                ? "not everyone gets the reference"
                : complete
                  ? "everyone gets both tests"
                  : "who gets the reference: to decide"}
            </Txt>
          </>
        ),
      };
    }

    case "prediction": {
      const aim = design("predictionAim");
      const split = aim.startsWith("Develop a new model and validate");
      const existing = aim.startsWith("Externally validate") || aim.startsWith("Update");
      return {
        height: 172,
        body: (
          <>
            <Txt x={38} y={14}>
              predictors
            </Txt>
            {[0, 1, 2, 3].map((i) => (
              <g key={i}>
                <rect x={10} y={22 + i * 24} width="56" height="16" rx="8" fill="none" stroke="currentColor" strokeWidth={SW} />
                <Line d={`M66 ${30 + i * 24} L106 ${54 + i * 6}`} />
              </g>
            ))}
            <Box x={108} y={40} w={70} h={46} lines={["Model"]} solid />
            <Arrow d="M178 58 C 194 54, 192 39, 206 39" />
            <Box x={210} y={24} w={102} h={30} lines={["Predicted risk"]} />
            <Box x={210} y={84} w={102} h={34} lines={["Observed", "outcome"]} />
            <Compare x={261} y1={54} y2={84} label="agree?" />
            {split ? (
              <>
                <rect x="8" y="136" width="196" height="16" rx="1.5" fill="currentColor" />
                <Txt x={106} y={147} dark>
                  develop
                </Txt>
                <rect x="208" y="136" width="104" height="16" rx="1.5" fill="none" stroke="currentColor" strokeWidth={SW} />
                <Txt x={260} y={147}>
                  validate
                </Txt>
                <Txt x={160} y={166} dim>
                  separate data for each
                </Txt>
              </>
            ) : (
              <>
                <rect
                  x="8"
                  y="136"
                  width="304"
                  height="16"
                  rx="1.5"
                  fill={existing || !aim ? "none" : "currentColor"}
                  stroke="currentColor"
                  strokeWidth={SW}
                  strokeDasharray={aim ? undefined : "4 3"}
                />
                <Txt x={160} y={147} dark={!existing && !!aim}>
                  {aim.startsWith("Externally")
                    ? "an existing model, tested in new data"
                    : aim.startsWith("Update")
                      ? "an existing model, updated"
                      : aim
                        ? "develop, then validate"
                        : "develop a model, or validate one?"}
                </Txt>
                <Txt x={160} y={166} dim>
                  {existing
                    ? "validation in people it has not seen"
                    : aim
                      ? "validated by resampling the same data"
                      : "the aim is still to decide"}
                </Txt>
              </>
            )}
          </>
        ),
      };
    }

    case "reliability":
      return {
        height: 156,
        body: (
          <>
            <Txt x={30} y={20}>
              same people
            </Txt>
            {[0, 1, 2, 3, 4].map((i) => (
              <circle key={i} cx={30} cy={38 + i * 18} r="4" fill="currentColor" />
            ))}
            <Arrow d="M44 62 C 62 60, 62 45, 80 45" />
            <Arrow d="M44 86 C 62 88, 62 111, 80 111" />
            <Box x={84} y={30} w={86} h={30} lines={["Rating 1"]} solid />
            <Box x={84} y={96} w={86} h={30} lines={["Rating 2"]} />
            <Arrow d="M170 45 C 190 45, 190 70, 206 74" />
            <Arrow d="M170 111 C 190 111, 190 86, 206 82" />
            <circle cx="244" cy="78" r="26" fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeWidth={SW} />
            <circle cx="274" cy="78" r="26" fill="none" stroke="currentColor" strokeWidth={SW} />
            <path d="M259 56.8 a26 26 0 0 1 0 42.4 a26 26 0 0 1 0 -42.4 z" fill="currentColor" />
            <Txt x={259} y={122}>
              agreement
            </Txt>
            <Txt x={160} y={148} dim>
              the same thing, measured twice
            </Txt>
          </>
        ),
      };

    case "review": {
      const pooled = /meta-analysis/i.test(design("reviewType")) && !/without/i.test(design("reviewType"));
      const scoping = design("reviewType").startsWith("Scoping");
      return {
        height: 184,
        body: (
          <>
            <Box x={20} y={12} w={220} h={26} lines={["Records found"]} />
            <Arrow d="M130 38 V50" />
            <Box x={40} y={52} w={180} h={26} lines={["Titles screened"]} />
            <Arrow d="M130 78 V90" />
            <Box x={60} y={92} w={140} h={26} lines={["Full text read"]} />
            <Arrow d="M130 118 V130" />
            <Box x={80} y={132} w={100} h={26} lines={["Included"]} solid />
            <Arrow d="M220 65 H258" />
            <Txt x={262} y={68} anchor="start" dim>
              excluded
            </Txt>
            <Arrow d="M200 105 H258" />
            <Txt x={262} y={108} anchor="start" dim>
              excluded
            </Txt>
            <Txt x={130} y={176} dim>
              {pooled ? "then pooled in a meta-analysis" : scoping ? "then mapped, not pooled" : "then brought together"}
            </Txt>
          </>
        ),
      };
    }

    case "qualitative": {
      const how = plan.list("design", "qualData");
      const source = how.includes("Focus groups") && !how.includes("Individual interviews")
        ? "focus groups"
        : how.length && !how.includes("Individual interviews") && !how.includes("Focus groups")
          ? "what is recorded"
          : "what people say";
      const approach = design("qualApproach");
      return {
        height: 172,
        body: (
          <>
            <Txt x={46} y={14}>
              {source}
            </Txt>
            {[0, 1, 2].map((i) => (
              <g key={i}>
                <path
                  d={`M12 ${24 + i * 42} h64 a4 4 0 0 1 4 4 v18 a4 4 0 0 1 -4 4 h-44 l-8 8 v-8 h-12 a4 4 0 0 1 -4 -4 v-18 a4 4 0 0 1 4 -4 z`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={SW}
                />
                <Line d={`M18 ${33 + i * 42} h50 M18 ${41 + i * 42} h36`} />
              </g>
            ))}
            <Arrow d="M88 80 H110" />
            <Txt x={152} y={14}>
              codes
            </Txt>
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <rect
                key={i}
                x={116 + (i % 2) * 38}
                y={24 + Math.floor(i / 2) * 29}
                width="34"
                height="14"
                rx="7"
                fill={i % 3 === 0 ? "currentColor" : "none"}
                stroke="currentColor"
                strokeWidth={SW}
              />
            ))}
            <Arrow d="M194 80 H216" />
            <Txt x={266} y={14}>
              themes
            </Txt>
            <Box x={220} y={24} w={92} h={30} lines={["Theme"]} solid />
            <Box x={220} y={66} w={92} h={30} lines={["Theme"]} solid />
            <Box x={220} y={108} w={92} h={30} lines={["Theme"]} solid />
            <Txt x={160} y={162} dim>
              {approach && approach !== "Not yet decided" ? approach : "meaning built up from the data"}
            </Txt>
          </>
        ),
      };
    }

    case "mixed": {
      const how = design("mixedDesign");
      if (how.startsWith("Explanatory") || how.startsWith("Exploratory")) {
        const numbersFirst = how.startsWith("Explanatory");
        return {
          height: 136,
          body: (
            <>
              <Box x={6} y={40} w={92} h={40} lines={[numbersFirst ? "Numbers" : "Words"]} solid={numbersFirst} />
              <Arrow d="M98 60 H112" />
              <Box x={116} y={40} w={92} h={40} lines={[numbersFirst ? "Words" : "Numbers"]} solid={!numbersFirst} />
              <Arrow d="M208 60 H222" />
              <Box x={226} y={40} w={88} h={40} lines={["Integrate"]} dashed />
              <Txt x={52} y={30} dim>
                first
              </Txt>
              <Txt x={162} y={30} dim>
                then
              </Txt>
              <Txt x={160} y={106}>
                {numbersFirst ? "interviews explain the numbers" : "numbers test what interviews found"}
              </Txt>
              <Txt x={160} y={122} dim>
                one strand builds on the other
              </Txt>
            </>
          ),
        };
      }
      if (how.startsWith("Embedded")) {
        return {
          height: 150,
          body: (
            <>
              <rect x="30" y="20" width="260" height="96" rx="2" fill="none" stroke="currentColor" strokeWidth={SW} />
              <Txt x={44} y={36} anchor="start">
                main study
              </Txt>
              <Box x={150} y={52} w={124} h={46} lines={["Embedded", "component"]} solid />
              <Txt x={160} y={136} dim>
                one strand sits inside the other
              </Txt>
            </>
          ),
        };
      }
      return {
        height: 160,
        body: (
          <>
            <Box x={14} y={22} w={116} h={36} lines={["Numbers"]} solid />
            <Box x={14} y={92} w={116} h={36} lines={["Words"]} />
            <Arrow d="M130 40 C 160 40, 166 70, 194 72" />
            <Arrow d="M130 110 C 160 110, 166 80, 194 78" />
            <Box x={198} y={52} w={108} h={46} lines={["Integrate"]} dashed />
            {how && (
              <Txt x={72} y={78} dim>
                at the same time
              </Txt>
            )}
            <Txt x={160} y={150} dim>
              {how ? "two strands, brought together" : "how the two strands fit: to decide"}
            </Txt>
          </>
        ),
      };
    }

    case "pilot":
      return {
        height: 160,
        body: (
          <>
            <Txt x={50} y={30} dim>
              tests the methods
            </Txt>
            <Box x={8} y={46} w={84} h={46} lines={["Small", "pilot"]} solid />
            <Txt x={50} y={108} dim>
              not the effect
            </Txt>
            <Arrow d="M92 69 H118" />
            <path d="M146 45 L170 69 L146 93 L122 69 Z" fill="none" stroke="currentColor" strokeWidth={SW} />
            <Txt x={146} y={72} size={8}>
              met?
            </Txt>
            <Txt x={146} y={112} dim>
              criteria
            </Txt>
            <Arrow d="M164 62 C 186 54, 188 33, 210 33" />
            <Arrow d="M170 69 H210" />
            <Arrow d="M164 76 C 186 84, 188 105, 210 105" />
            <Box x={214} y={20} w={98} h={26} lines={["Go: main study"]} solid />
            <Box x={214} y={56} w={98} h={26} lines={["Amend first"]} />
            <Box x={214} y={92} w={98} h={26} lines={["Stop"]} dashed />
            <Txt x={160} y={146} dim>
              decided by criteria set in advance
            </Txt>
          </>
        ),
      };
  }
}

export default function DesignSchematic({ info, plan }: { info: DesignInfo; plan: PlanReader }) {
  const head = `head-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const { height, body } = draw(info, plan);
  return (
    <svg
      viewBox={`0 0 320 ${height}`}
      role="img"
      aria-label={`Schematic of ${info.noun}. ${info.about}`}
      className="mx-auto block w-full max-w-[30rem]"
    >
      <defs>
        <marker id={head} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0.5 L7.5 4 L0 7.5 Z" fill="currentColor" />
        </marker>
      </defs>
      <Head.Provider value={head}>{body}</Head.Provider>
    </svg>
  );
}
