// One small line drawing per stop on the journey. They are drawn on a 24-unit
// grid in the current text colour, so the same emblem serves as a station on
// the route, the tile in a stage banner and the faint mark behind it.

import type { ReactNode } from "react";
import type { StageId } from "./stages";

const DRAWINGS: Record<StageId, ReactNode> = {
  // Question: a compass, to set the direction.
  question: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M15.6 8.4l-2.1 5.1-5.1 2.1 2.1-5.1z" />
      <path d="M12 3v1.6M12 19.4V21M3 12h1.6M19.4 12H21" />
    </>
  ),
  // Literature: an open book.
  literature: (
    <>
      <path d="M12 6.6C10.2 5.3 7.7 4.8 4.5 5.1v13c3.2-.3 5.7.2 7.5 1.5 1.8-1.3 4.3-1.8 7.5-1.5v-13c-3.2-.3-5.7.2-7.5 1.5z" />
      <path d="M12 6.6v13" />
    </>
  ),
  // Design: a path that divides.
  design: (
    <>
      <circle cx="4.8" cy="12" r="1.8" />
      <path d="M6.6 12h2.6c3 0 3-5 6-5h2.2M9.2 12c3 0 3 5 6 5h2.2" />
      <circle cx="19.2" cy="7" r="1.8" />
      <circle cx="19.2" cy="17" r="1.8" />
    </>
  ),
  // Participants: people.
  participants: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3.4 19.2c0-3.3 2.4-5.6 5.6-5.6s5.6 2.3 5.6 5.6" />
      <circle cx="17.2" cy="9.2" r="2.3" />
      <path d="M16.6 13.7c2.5.3 4 2.2 4 5.1" />
    </>
  ),
  // Variables: a ruler.
  definitions: (
    <>
      <rect x="2.8" y="8.4" width="18.4" height="7.2" rx="1" />
      <path d="M6.4 8.4v3.2M9.2 8.4v2M12 8.4v3.2M14.8 8.4v2M17.6 8.4v3.2" />
    </>
  ),
  // Sample size: counters, some of them filled.
  sampleSize: (
    <>
      <circle cx="6" cy="6" r="1.9" fill="currentColor" />
      <circle cx="12" cy="6" r="1.9" fill="currentColor" />
      <circle cx="18" cy="6" r="1.9" fill="currentColor" />
      <circle cx="6" cy="12" r="1.9" fill="currentColor" />
      <circle cx="12" cy="12" r="1.9" fill="currentColor" />
      <circle cx="18" cy="12" r="1.9" />
      <circle cx="6" cy="18" r="1.9" />
      <circle cx="12" cy="18" r="1.9" />
      <circle cx="18" cy="18" r="1.9" />
    </>
  ),
  // Analysis: a distribution on its axis.
  analysis: (
    <>
      <path d="M2.8 20h18.4" />
      <path d="M3 16.8c2.7 0 3.9-1.4 5-4.6 1.1-3.3 2.2-6.4 4-6.4s2.9 3.1 4 6.4c1.1 3.2 2.3 4.6 5 4.6" />
    </>
  ),
  // Review: the flag at the end of the route.
  review: (
    <>
      <path d="M6 21V3.6" />
      <path d="M6 4.6h11.4l-2.6 3.6 2.6 3.6H6" />
    </>
  ),
};

export default function Emblem({
  id,
  className = "",
  strokeWidth = 1.5,
}: {
  id: StageId;
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      {DRAWINGS[id]}
    </svg>
  );
}
