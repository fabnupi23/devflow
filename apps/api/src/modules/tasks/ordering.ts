/**
 * Kanban ordering with fractional positions.
 *
 * Moving a card writes a single row: its new position is the midpoint of its new neighbours.
 * Repeated insertions into the same gap halve it each time; when the gap becomes too small
 * the whole column is renumbered with even spacing (rare, and done in the same transaction).
 */

export const GAP = 1024;
export const MIN_GAP = 1e-6;

export interface Placement {
  position: number;
  /** When set, the siblings must be renumbered to these positions (same order as given). */
  rebalanced?: number[];
}

/** Position for a card inserted at `index` among siblings sorted by position. */
export function placeAt(siblings: readonly number[], index: number): Placement {
  const at = Math.max(0, Math.min(index, siblings.length));
  const before = siblings[at - 1];
  const after = siblings[at];
  if (before === undefined && after === undefined) return { position: GAP };
  if (before === undefined) return { position: (after as number) - GAP };
  if (after === undefined) return { position: before + GAP };
  if (after - before > MIN_GAP) return { position: (before + after) / 2 };
  return {
    position: (at + 1) * GAP,
    rebalanced: siblings.map((_, k) => (k < at ? k + 1 : k + 2) * GAP),
  };
}
