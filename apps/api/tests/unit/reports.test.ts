import { describe, expect, it } from "vitest";
import { progressPercent } from "../../src/modules/projects/projects.service.js";
import { startOfUtcDay, startOfUtcWeek } from "../../src/modules/reports/reports.service.js";

describe("report helpers", () => {
  it("computes progress with one decimal and handles empty projects", () => {
    expect(progressPercent(0, 0)).toBe(0);
    expect(progressPercent(1, 3)).toBe(33.3);
    expect(progressPercent(2, 3)).toBe(66.7);
    expect(progressPercent(4, 4)).toBe(100);
  });

  it("truncates to the UTC day and ISO week", () => {
    expect(startOfUtcDay(new Date("2026-12-09T23:59:59Z")).toISOString()).toBe(
      "2026-12-09T00:00:00.000Z",
    );
    expect(startOfUtcWeek(new Date("2026-12-09T12:00:00Z")).toISOString()).toBe(
      "2026-12-07T00:00:00.000Z",
    );
    expect(startOfUtcWeek(new Date("2026-12-13T23:00:00Z")).toISOString()).toBe(
      "2026-12-07T00:00:00.000Z",
    );
    expect(startOfUtcWeek(new Date("2026-12-07T00:00:00Z")).toISOString()).toBe(
      "2026-12-07T00:00:00.000Z",
    );
  });
});
