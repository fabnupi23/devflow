import { describe, expect, it } from "vitest";
import { GAP, MIN_GAP, placeAt } from "../../src/modules/tasks/ordering.js";

describe("placeAt", () => {
  it("starts an empty column at GAP", () => {
    expect(placeAt([], 0)).toEqual({ position: GAP });
    expect(placeAt([], 5)).toEqual({ position: GAP });
  });

  it("places before the first and after the last card", () => {
    expect(placeAt([1024, 2048], 0)).toEqual({ position: 0 });
    expect(placeAt([1024, 2048], 2)).toEqual({ position: 3072 });
    expect(placeAt([1024, 2048], 50)).toEqual({ position: 3072 });
    expect(placeAt([1024, 2048], -3)).toEqual({ position: 0 });
  });

  it("uses the midpoint between neighbours", () => {
    expect(placeAt([1024, 2048], 1)).toEqual({ position: 1536 });
  });

  it("rebalances the column when neighbours are too close", () => {
    const tight = [1, 1 + MIN_GAP / 2, 7];
    expect(placeAt(tight, 1)).toEqual({ position: 2048, rebalanced: [1024, 3072, 4096] });
  });

  it("keeps order stable across many insertions at the same spot", () => {
    let column = [1024, 2048];
    for (let i = 0; i < 60; i += 1) {
      const { position, rebalanced } = placeAt(column, 1);
      const siblings = rebalanced ?? column;
      column = [...siblings.slice(0, 1), position, ...siblings.slice(1)].sort((a, b) => a - b);
      expect(new Set(column).size).toBe(column.length);
    }
    expect(column).toHaveLength(62);
  });
});
