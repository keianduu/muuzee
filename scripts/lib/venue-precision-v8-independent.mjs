const OUTCOMES = new Set(["verified_correct", "verified_false", "identity_mismatch", "uncertain"]);
const IDENTITY_RESULTS = new Set(["confirmed", "identity_mismatch", "uncertain"]);
const RELEVANCE_RESULTS = new Set(["eligible", "ineligible", "uncertain"]);
const ACTIVITY_RESULTS = new Set(["active", "temporary_closed", "permanent_closed", "uncertain"]);

function clamp(value) {
  return Math.max(0, Math.min(1, value));
}

export function wilsonScoreInterval(successes, sampleSize, z = 1.959963984540054) {
  if (!Number.isInteger(successes) || !Number.isInteger(sampleSize) || sampleSize <= 0 || successes < 0 || successes > sampleSize) {
    throw new Error("Invalid Wilson interval input.");
  }
  const proportion = successes / sampleSize;
  const z2 = z ** 2;
  const denominator = 1 + z2 / sampleSize;
  const center = (proportion + z2 / (2 * sampleSize)) / denominator;
  const margin = z * Math.sqrt((proportion * (1 - proportion) + z2 / (4 * sampleSize)) / sampleSize) / denominator;
  return {
    lower: clamp(center - margin),
    upper: clamp(center + margin),
    method: "Two-sided 95% Wilson score interval without finite-population correction; conservative for the fixed-size SRS without replacement.",
  };
}

function validateOutcome(record) {
  if (!OUTCOMES.has(record.outcome)) throw new Error(`Invalid outcome: ${record.sampleId}`);
  if (!IDENTITY_RESULTS.has(record.identityResult)) throw new Error(`Invalid identity result: ${record.sampleId}`);
  if (!RELEVANCE_RESULTS.has(record.relevanceResult)) throw new Error(`Invalid relevance result: ${record.sampleId}`);
  if (!ACTIVITY_RESULTS.has(record.activityResult)) throw new Error(`Invalid activity result: ${record.sampleId}`);
  if (!Array.isArray(record.evidenceUrls) || record.evidenceUrls.length === 0 || !record.rationale?.trim()) {
    throw new Error(`Incomplete facility evidence: ${record.sampleId}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(record.evidenceCheckedDate || "")) {
    throw new Error(`Missing evidence checked date: ${record.sampleId}`);
  }
  const correct = record.identityResult === "confirmed"
    && record.relevanceResult === "eligible"
    && ["active", "temporary_closed"].includes(record.activityResult);
  if (record.outcome === "verified_correct" && !correct) throw new Error(`Verified-correct result contradicts dimensions: ${record.sampleId}`);
  if (record.outcome === "identity_mismatch" && record.identityResult !== "identity_mismatch") throw new Error(`Identity mismatch outcome contradicts identity result: ${record.sampleId}`);
  if (record.outcome === "verified_false" && record.identityResult !== "confirmed") throw new Error(`Verified-false result lacks confirmed identity: ${record.sampleId}`);
  if (record.outcome === "verified_false" && record.relevanceResult !== "ineligible" && record.activityResult !== "permanent_closed") {
    throw new Error(`Verified-false result lacks ineligibility or permanent closure: ${record.sampleId}`);
  }
}

export function evaluateV8IndependentVerification({ packet, plan, batches, developmentCensus, coverageBenchmark, manifestSummary }) {
  const expected = packet.selected;
  const records = batches.flatMap((batch) => batch.records);
  if (expected.length !== plan.sampleSize || records.length !== plan.sampleSize) throw new Error("Independent holdout sample size mismatch.");
  const expectedIds = expected.map((record) => record.sampleId).sort();
  const actualIds = records.map((record) => record.sampleId).sort();
  if (new Set(actualIds).size !== actualIds.length) throw new Error("Duplicate independent holdout sample ID.");
  if (JSON.stringify(expectedIds) !== JSON.stringify(actualIds)) throw new Error("Independent holdout packet and evidence IDs differ.");
  const expectedById = new Map(expected.map((record) => [record.sampleId, record]));
  for (const record of records) {
    const source = expectedById.get(record.sampleId);
    if (JSON.stringify([...record.qids].sort()) !== JSON.stringify([...source.qids].sort()) || record.name !== source.name) {
      throw new Error(`Independent holdout identity mismatch: ${record.sampleId}`);
    }
    validateOutcome(record);
  }
  if (developmentCensus.records.length !== plan.developmentCaseCount) throw new Error("Development census count mismatch.");
  if (developmentCensus.records.some((record) => record.outcome !== "verified_correct" || !record.evidenceUrls?.length)) {
    throw new Error("Development census contains a non-correct or unevidenced record.");
  }
  const counts = Object.fromEntries([...OUTCOMES].map((outcome) => [outcome, records.filter((record) => record.outcome === outcome).length]));
  const interval = wilsonScoreInterval(counts.verified_correct, records.length);
  const pointEstimate = counts.verified_correct / records.length;
  const fullPointEstimate = (developmentCensus.records.length + plan.samplingFrameSize * pointEstimate) / plan.populationSize;
  const fullInterval = {
    lower: (developmentCensus.records.length + plan.samplingFrameSize * interval.lower) / plan.populationSize,
    upper: (developmentCensus.records.length + plan.samplingFrameSize * interval.upper) / plan.populationSize,
    method: "Development cases are a separately evidenced census domain; the independent SRS Wilson bounds are projected only over the non-development frame.",
  };
  const knownFalse = records.filter((record) => record.outcome === "verified_false");
  const identityMismatches = records.filter((record) => record.outcome === "identity_mismatch");
  const targetAssessment = {
    target: 0.95,
    semanticCoverageComplete: records.length === plan.sampleSize,
    independentLowerBoundMeetsTarget: interval.lower >= 0.95,
    fullPopulationLowerBoundMeetsTarget: fullInterval.lower >= 0.95,
    clearFalseKeepCount: knownFalse.length,
    identityMismatchCount: identityMismatches.length,
    coverageBenchmarkPass: coverageBenchmark.present === 56 && coverageBenchmark.keep === 56 && coverageBenchmark.falseExclusionObserved === 0,
    relationSafetyPass: manifestSummary.integrity.excludedWithServiceProtection === 0,
  };
  targetAssessment.productionRolloutGatePass = targetAssessment.semanticCoverageComplete
    && targetAssessment.independentLowerBoundMeetsTarget
    && targetAssessment.fullPopulationLowerBoundMeetsTarget
    && targetAssessment.clearFalseKeepCount === 0
    && targetAssessment.identityMismatchCount === 0
    && targetAssessment.coverageBenchmarkPass
    && targetAssessment.relationSafetyPass;
  return {
    methodology: plan.methodology,
    evaluatedAt: "2026-12-03",
    policyVersion: plan.methodology.policyVersion,
    manifestChecksum: plan.methodology.manifestChecksum,
    population: {
      keep: plan.populationSize,
      developmentCensus: plan.developmentCaseCount,
      independentSamplingFrame: plan.samplingFrameSize,
      sample: plan.sampleSize,
      selectionProbability: plan.methodology.selectionProbability,
    },
    actualSemanticAdjudicationCoverage: records.length / plan.sampleSize,
    counts,
    conservativeIndependentPrecision: pointEstimate,
    independentConfidenceInterval95: interval,
    fullPopulationProjection: {
      conservativePrecision: fullPointEstimate,
      confidenceInterval95: fullInterval,
      developmentCasesAreNotIndependentHoldoutObservations: true,
    },
    targetAssessment,
    falseKeepRecords: knownFalse,
    identityMismatchRecords: identityMismatches,
    uncertainRecords: records.filter((record) => record.outcome === "uncertain"),
    records: [...records].sort((left, right) => left.sampleId.localeCompare(right.sampleId)),
  };
}
