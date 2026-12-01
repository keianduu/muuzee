import { describe, expect, it } from "vitest";
import { calculateStratifiedPrecision, evaluateCoverageBenchmark } from "./evaluate-venue-precision-v7.mjs";

describe("Venue precision v7 evaluation", () => {
  it("counts uncertain records as incorrect and uses finite-population correction", () => {
    const records = [
      { stratum: "a", outcome: "verified_correct" },
      { stratum: "a", outcome: "verified_correct" },
      { stratum: "a", outcome: "uncertain" },
      { stratum: "b", outcome: "verified_correct" },
    ];
    const result = calculateStratifiedPrecision(records, { a: 6, b: 1 });
    expect(result.conservativeWeightedPrecision).toBeCloseTo(5 / 7);
    expect(result.standardError).toBeGreaterThan(0);
    expect(result.confidenceInterval95.lower).toBeLessThan(result.conservativeWeightedPrecision);
  });

  it("reports Review and Exclude benchmark targets as false-exclusion observations", () => {
    const manifest = { records: [
      { venueId: "1", qids: ["Q1"], name: "Keep Museum", nameEn: null, decision: "keep" },
      { venueId: "2", qids: ["Q2"], name: "Review Museum", nameEn: null, decision: "review" },
      { venueId: "3", qids: [], name: "Name-only Museum", nameEn: null, decision: "keep" },
    ] };
    const benchmark = { version: "test", japan: [
      { qid: "Q1", name: "Keep" },
      { qid: "Q2", name: "Review" },
      { qid: null, name: "Name-only Museum" },
      { qid: "Q3", name: "Missing" },
    ] };
    const result = evaluateCoverageBenchmark(manifest, benchmark);
    expect(result).toMatchObject({ total: 4, present: 3, keep: 2, review: 1, missingAcquisitionGap: 1, falseExclusionObserved: 1 });
  });
});
