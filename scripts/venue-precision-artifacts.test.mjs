import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const summary = JSON.parse(readFileSync("data/venue-eligibility/venue-eligibility-summary.v3.json", "utf8"));
const precision = JSON.parse(readFileSync("data/venue-eligibility/venue-precision-audit.v3.json", "utf8"));
const benchmark = JSON.parse(readFileSync("data/venue-eligibility/venue-quality-benchmark.v3.json", "utf8"));
const coverage = JSON.parse(readFileSync("data/venue-eligibility/venue-coverage-gaps.v3.json", "utf8"));
const v8Summary = JSON.parse(readFileSync("data/venue-eligibility/venue-eligibility-summary.v8.json", "utf8"));
const v8Precision = JSON.parse(readFileSync("data/venue-eligibility/venue-precision-audit.v8.json", "utf8"));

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

describe("Venue precision v8 public artifacts", () => {
  it("restores every present benchmark facility while preserving the full partition", () => {
    expect(v8Summary.counts).toEqual({ keep: 611, review: 3_736, exclude: 599 });
    expect(Object.values(v8Summary.counts).reduce((sum, value) => sum + value, 0)).toBe(4_946);
    expect(v8Summary.restoredByOfficialBenchmark).toHaveLength(5);
    expect(v8Precision.coverageBenchmark).toMatchObject({ total: 63, present: 56, keep: 56, missingAcquisitionGap: 7, falseExclusionObserved: 0 });
  });

  it("keeps rollout on hold when the independent verification misses the precision gate", () => {
    expect(v8Precision.productionApplicability).toBe("hold");
    expect(v8Precision.population).toMatchObject({ keep: 611, developmentCensus: 58, independentSamplingFrame: 553, sample: 150 });
    expect(v8Precision.counts).toEqual({ verified_correct: 141, verified_false: 4, identity_mismatch: 0, uncertain: 5 });
    expect(v8Precision.independentConfidenceInterval95.lower).toBeLessThan(0.95);
    expect(v8Precision.targetAssessment).toMatchObject({
      semanticCoverageComplete: true,
      independentLowerBoundMeetsTarget: false,
      fullPopulationLowerBoundMeetsTarget: false,
      clearFalseKeepCount: 4,
      coverageBenchmarkPass: true,
      relationSafetyPass: true,
      productionRolloutGatePass: false,
    });
  });

  it("does not publish Production UUIDs in tracked eligibility JSON", () => {
    const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;
    const files = readdirSync("data/venue-eligibility").filter((name) => name.endsWith(".json"));
    for (const file of files) expect(readFileSync(`data/venue-eligibility/${file}`, "utf8"), file).not.toMatch(uuid);
  });
});
