/**
 * Availability of a group of dashboard data sources.
 *
 * A dashboard that sums several requests must never turn a failed request into
 * a genuine zero. These helpers let a page say "unavailable" (no source
 * answered), "partial" (some answered) and "ready" (all answered) instead of
 * silently reporting 0.
 */

export interface SourceState {
  /** The request is in flight. */
  isLoading: boolean;
  /** The request failed. */
  isError: boolean;
  /** The request returned data (an empty list still counts as data). */
  hasData: boolean;
}

export type Availability = "idle" | "loading" | "ready" | "partial" | "unavailable";

export function summarizeAvailability(states: readonly SourceState[]): Availability {
  if (states.length === 0) return "idle";
  const loaded = states.filter((state) => state.hasData).length;
  if (loaded === states.length) return "ready";
  if (loaded > 0) return "partial";
  // A source still in flight can still answer, so a failure elsewhere is not
  // yet final; only report "unavailable" once every request has settled.
  if (states.some((state) => state.isLoading)) return "loading";
  if (states.some((state) => state.isError)) return "unavailable";
  return "loading";
}

/** A value that is either a real number or explicitly unavailable. */
export type MaybeNumber = number | null;

/**
 * Sum a metric across sources. Returns `null` when no source answered, so the
 * caller renders "—" rather than a fabricated zero.
 */
export function sumAvailable<T>(rows: readonly T[], pick: (row: T) => number): MaybeNumber {
  if (rows.length === 0) return null;
  return rows.reduce((total, row) => total + pick(row), 0);
}

/** Human-readable note for a metric whose sources are only partly readable. */
export function partialNote(availability: Availability, loaded: number, total: number): string | null {
  if (availability === "partial") return `${loaded} of ${total} companies readable`;
  return null;
}
