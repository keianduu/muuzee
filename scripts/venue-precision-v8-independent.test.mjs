import { describe, expect, it } from "vitest";
import { evaluateV8IndependentVerification, wilsonScoreInterval } from "./lib/venue-precision-v8-independent.mjs";

function sample(index, outcome = "verified_correct") {
  return {
    sampleId: `sample-${index}`,
    qids: [`Q${index}`],
    name: `Venue ${index}`,
    identityResult: "confirmed",
    relevanceResult: outcome === "verified_false" ? "ineligible" : "eligible",
    activityResult: "active",
    evidenceUrls: [`https://official.test/${index}`],
    rationale: `Facility-specific evidence ${index}`,
    evidenceCheckedDate: "2026-12-03",
    outcome,
  };
}

function fixture(outcomes = {}) {
  const selected = Array.from({ length: 150 }, (_, index) => ({ sampleId: `sample-${index}`, qids: [`Q${index}`], name: `Venue ${index}` }));
  const records = selected.map((record, index) => sample(index, outcomes[index]));
  return {
    packet: { selected },
    plan: { sampleSize: 150, populationSize: 611, developmentCaseCount: 58, samplingFrameSize: 553, methodology: { policyVersion: "2026-12-03.8-proposal", manifestChecksum: "checksum", selectionProbability: 150 / 553 } },
    batches: [{ records }],
    developmentCensus: { records: Array.from({ length: 58 }, (_, index) => ({ outcome: "verified_correct", evidenceUrls: [`https://development.test/${index}`] })) },
    coverageBenchmark: { present: 56, keep: 56, falseExclusionObserved: 0 },
    manifestSummary: { integrity: { excludedWithServiceProtection: 0 } },
  };
}

describe("Venue precision v8 independent evaluation", () => {
  it("uses a non-degenerate Wilson lower bound when no error is observed", () => {
    const interval = wilsonScoreInterval(150, 150);
    expect(interval.lower).toBeGreaterThan(0.95);
    expect(interval.lower).toBeLessThan(1);
  });

  it("passes only a complete independent sample with no clear false Keep", () => {
    const result = evaluateV8IndependentVerification(fixture());
    expect(result.targetAssessment.productionRolloutGatePass).toBe(true);
    expect(result.fullPopulationProjection.developmentCasesAreNotIndependentHoldoutObservations).toBe(true);
  });

  it("fails the rollout gate when a verified false Keep is found", () => {
    const result = evaluateV8IndependentVerification(fixture({ 10: "verified_false" }));
    expect(result.counts.verified_false).toBe(1);
    expect(result.targetAssessment.productionRolloutGatePass).toBe(false);
  });
});
