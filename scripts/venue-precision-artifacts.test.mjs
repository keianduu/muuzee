import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const summary = JSON.parse(readFileSync("data/venue-eligibility/venue-eligibility-summary.v3.json", "utf8"));
const precision = JSON.parse(readFileSync("data/venue-eligibility/venue-precision-audit.v3.json", "utf8"));
const benchmark = JSON.parse(readFileSync("data/venue-eligibility/venue-quality-benchmark.v3.json", "utf8"));
const coverage = JSON.parse(readFileSync("data/venue-eligibility/venue-coverage-gaps.v3.json", "utf8"));

describe("Venue precision v3 public artifacts", () => {
  it("partitions all Canonicals without activating Production v3", () => {
    expect(summary.total).toBe(4_946);
    expect(Object.values(summary.counts).reduce((sum, value) => sum + value, 0)).toBe(4_946);
    expect(summary.activeProductionPolicyUnchanged).toBe("2026-12-01.2");
    expect(summary.integrity).toMatchObject({
      duplicateVenueIds: 0,
      missingDecisions: 0,
      incompleteRelationStates: 0,
      excludedWithServiceProtection: 0,
      partitionMatchesTotal: true,
    });
    expect(summary.foreignKeyCount).toBe(24);
  });

  it("keeps the independent sample deterministic and does not hide uncertainty", () => {
    expect(precision.methodology.randomSeed).toBe("order3442-phase-c1-independent-holdout-2026-12-01");
    expect(precision.records).toHaveLength(120);
    expect(precision.counts.uncertain).toBeGreaterThan(0);
    expect(precision.currentKeepPrecision.method).toContain("Uncertain counted as incorrect");
    expect(precision.v3KeepPrecision.estimate).toBeLessThan(precision.mvpPrecisionTarget);
    expect(precision.records.every((record) => !("venueId" in record))).toBe(true);
  });

  it("expands Japanese coverage and keeps overseas scope curated", () => {
    expect(benchmark.japan.length).toBeGreaterThan(50);
    expect(new Set(benchmark.japan.map((item) => item.region)).size).toBeGreaterThanOrEqual(8);
    expect(benchmark.overseasCuratedProposal).toHaveLength(11);
    expect(coverage.japan.total).toBe(benchmark.japan.length);
    expect(coverage.japan.records.every((record) => record.matchBasis !== "official_domain")).toBe(true);
    expect(coverage.japan.missing).toBe(7);
  });
});
