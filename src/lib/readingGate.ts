// How many papers may be read at the same moment.
//
// A reading holds its PDF in memory several times over: as uploaded, as the
// text that is sent to the AI, and once more inside each request under way.
// A handful of large uploads arriving together could exhaust a small server
// and take the site down for everyone using it. The gate keeps the documents
// being read within a budget, and keeps one person from using all of it.
//
// Like the rate limits (see rateLimit.ts) this is counted in the server's
// memory, so it holds for one instance.

/** Why a reading cannot start: the person has enough under way, or the server has. */
export type Refusal = "yours" | "busy";

export interface ReadingGate {
  /**
   * Take room for a reading of a document of this many bytes. Returns `leave`,
   * to be called when the reading ends, however it ends — or the reason there
   * is no room.
   */
  enter(userId: string, bytes: number): { leave: () => void } | { refused: Refusal };
  /** Why a reading of this size could not start now, or null if it could. Takes nothing. */
  refusal(userId: string, bytes: number): Refusal | null;
}

interface State {
  bytes: number;
  byUser: Map<string, number>;
}

/**
 * A gate that admits readings while the documents under way stay within
 * `maxBytes` in total and each person has fewer than `maxPerUser`. A document
 * is always admitted when nothing else is being read, whatever its size.
 */
export function createReadingGate(name: string, maxBytes: number, maxPerUser: number): ReadingGate {
  // Kept on `globalThis` for the reason the rate limits are: a module can be
  // loaded more than once, and every copy has to count the same readings.
  const key = Symbol.for(`sciplan.readingGate.${name}`);
  const state = (): State => {
    const g = globalThis as { [key: symbol]: State | undefined };
    return (g[key] ??= { bytes: 0, byUser: new Map() });
  };

  function refusal(userId: string, bytes: number): Refusal | null {
    const s = state();
    if ((s.byUser.get(userId) ?? 0) >= maxPerUser) return "yours";
    if (s.bytes > 0 && s.bytes + bytes > maxBytes) return "busy";
    return null;
  }

  function enter(userId: string, bytes: number) {
    const refused = refusal(userId, bytes);
    if (refused) return { refused };
    const size = Math.max(0, bytes);
    const s = state();
    s.bytes += size;
    s.byUser.set(userId, (s.byUser.get(userId) ?? 0) + 1);
    let left = false;
    return {
      leave() {
        if (left) return;
        left = true;
        const now = state();
        now.bytes = Math.max(0, now.bytes - size);
        const mine = (now.byUser.get(userId) ?? 1) - 1;
        if (mine > 0) now.byUser.set(userId, mine);
        else now.byUser.delete(userId);
      },
    };
  }

  return { enter, refusal };
}
