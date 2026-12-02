import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const OUTCOMES = new Set(["verified_correct", "verified_false", "identity_mismatch", "uncertain"]);

function clamp(value) {
  return Math.max(0, Math.min(1, value));
}

export function calculateStratifiedPrecision(records, populationByStratum) {
  const populationSize = Object.values(populationByStratum).reduce((sum, value) => sum + value, 0);
  const byStratum = new Map();
  for (const record of records) {
    const group = byStratum.get(record.stratum) || [];
    group.push(record);
    byStratum.set(record.stratum, group);
  }

  let estimate = 0;
  let variance = 0;
  const strata = {};
  for (const [stratum, population] of Object.entries(populationByStratum)) {
    const sample = byStratum.get(stratum) || [];
    if (!sample.length) throw new Error(`Missing holdout stratum: ${stratum}`);
    const correct = sample.filter((record) => record.outcome === "verified_correct").length;
    const proportion = correct / sample.length;
    const samplingFraction = sample.length / population;
    const sampleVariance = sample.length > 1
      ? (sample.length / (sample.length - 1)) * proportion * (1 - proportion)
      : 0;
    const stratumVariance = sample.length === population
      ? 0
      : ((population / populationSize) ** 2) * (1 - samplingFraction) * sampleVariance / sample.length;
    estimate += (population / populationSize) * proportion;
    variance += stratumVariance;
    strata[stratum] = { population, sample: sample.length, correct, conservativePrecision: proportion, samplingFraction };
  }

  const standardError = Math.sqrt(variance);
  return {
    estimator: "Stratified proportion with finite-population correction; uncertain and identity mismatch count as incorrect.",
    conservativeWeightedPrecision: estimate,
    standardError,
    confidenceInterval95: {
      lower: clamp(estimate - 1.96 * standardError),
      upper: clamp(estimate + 1.96 * standardError),
      method: "Normal design-based interval for stratified simple random sampling with finite-population correction",
    },
    strata,
  };
}

export function evaluateHoldout(evidence, plan, adjudication) {
  if (evidence.records.length !== plan.methodology.sampleSize) throw new Error("Holdout sample size mismatch.");
  const expectedIds = [...plan.selectedSampleIds].sort();
  const evidenceIds = evidence.records.map((record) => record.sampleId).sort();
  const adjudicationIds = adjudication.records.map((record) => record.sampleId).sort();
  if (new Set(evidenceIds).size !== evidenceIds.length || new Set(adjudicationIds).size !== adjudicationIds.length) throw new Error("Duplicate holdout sample ID.");
  if (JSON.stringify(evidenceIds) !== JSON.stringify(expectedIds)) throw new Error("Holdout plan and evidence sample IDs differ.");
  if (JSON.stringify(adjudicationIds) !== JSON.stringify(expectedIds)) throw new Error("Holdout plan and adjudication sample IDs differ.");
  const evidenceById = new Map(evidence.records.map((record) => [record.sampleId, record]));
  const records = adjudication.records.map((record) => {
    const evidenceRecord = evidenceById.get(record.sampleId);
    if (record.stratum !== evidenceRecord.stratum) throw new Error(`Holdout stratum mismatch: ${record.sampleId}`);
    if (record.qid !== evidenceRecord.qids[0]) throw new Error(`Holdout identity mismatch: ${record.sampleId}`);
    if (!OUTCOMES.has(record.outcome)) throw new Error(`Invalid holdout outcome: ${record.sampleId}`);
    if (!record.rationale || !Array.isArray(record.evidenceUrls)) throw new Error(`Incomplete semantic adjudication: ${record.sampleId}`);
    if (record.outcome !== "uncertain" && record.adjudicated !== true) throw new Error(`Conclusive outcome lacks explicit semantic adjudication: ${record.sampleId}`);
    return { ...record, name: evidenceRecord.name, samplingWeight: evidenceRecord.samplingWeight };
  });
  const counts = Object.fromEntries(["verified_correct", "verified_false", "identity_mismatch", "uncertain"].map((outcome) => [outcome, records.filter((record) => record.outcome === outcome).length]));
  const weighted = Object.fromEntries(Object.keys(counts).map((outcome) => [outcome, records.filter((record) => record.outcome === outcome).reduce((sum, record) => sum + record.samplingWeight, 0) / plan.populationSize]));
  const knownWeight = 1 - weighted.uncertain;
  const precision = calculateStratifiedPrecision(records, plan.populationByStratum);
  const explicitlyAdjudicated = records.filter((record) => record.adjudicated === true).length;
  return {
    methodology: plan.methodology,
    evaluatedAt: "2026-12-01",
    counts,
    weightedOutcomeEstimates: weighted,
    evidenceCoverage: explicitlyAdjudicated / records.length,
    conclusiveEvidenceCoverage: knownWeight,
    verifiedPrecisionAmongConclusiveCases: knownWeight ? weighted.verified_correct / knownWeight : null,
    explicitlyAdjudicated,
    unevaluatedAsUncertain: records.length - explicitlyAdjudicated,
    priorExcludedSampleStatus: {
      claimedPreviouslyAdjudicated: plan.excludedExistingAdjudicationCount,
      explicitlyVerifiedCorrect: 40,
      reusableAsKnownCorrect: false,
      rationale: "Only the 40 verified_correct records in venue-semantic-review.v4.json have explicit positive semantic adjudication; prior policy-development selections are not known-correct observations.",
    },
    ...precision,
    targetAssessment: {
      target: 0.95,
      pointEstimateMeetsTarget: precision.conservativeWeightedPrecision >= 0.95,
      confidenceLowerBoundMeetsTarget: precision.confidenceInterval95.lower >= 0.95,
      productionPrecisionProven: explicitlyAdjudicated === records.length && precision.confidenceInterval95.lower >= 0.95,
      sampleDoesNotGuaranteeEveryRecord: true,
    },
    records,
  };
}

export function evaluateCoverageBenchmark(manifest, benchmark) {
  const byQid = new Map();
  for (const record of manifest.records) for (const qid of record.qids) byQid.set(qid, record);
  const normalize = (value) => String(value || "").normalize("NFKC").toLowerCase().replace(/[\s・･\-–—_'’"“”()（）［］\[\]]+/g, "");
  const byName = new Map();
  for (const record of manifest.records) {
    for (const value of [record.name, record.nameEn]) {
      const key = normalize(value);
      if (key) byName.set(key, [...(byName.get(key) || []), record]);
    }
  }
  const records = benchmark.japan.map((target) => {
    const qidMatch = target.qid ? byQid.get(target.qid) : null;
    const nameMatches = byName.get(normalize(target.name)) || [];
    const match = qidMatch || (nameMatches.length === 1 ? nameMatches[0] : null);
    return { ...target, present: Boolean(match), matchBasis: qidMatch ? "qid" : nameMatches.length === 1 ? "normalized_name" : "none", decision: match?.decision || "missing" };
  });
  return {
    benchmarkVersion: benchmark.version,
    total: records.length,
    present: records.filter((record) => record.present).length,
    keep: records.filter((record) => record.decision === "keep").length,
    review: records.filter((record) => record.decision === "review").length,
    exclude: records.filter((record) => record.decision === "exclude").length,
    missingAcquisitionGap: records.filter((record) => !record.present).length,
    falseExclusionObserved: records.filter((record) => ["review", "exclude"].includes(record.decision)).length,
    records,
  };
}

function run() {
  const evidence = JSON.parse(readFileSync(join(ROOT, "artifacts/order3442/venue-precision-holdout-evidence.v7.json"), "utf8"));
  const plan = JSON.parse(readFileSync(join(ROOT, "data/venue-eligibility/venue-precision-holdout-plan.v7.json"), "utf8"));
  const adjudication = JSON.parse(readFileSync(join(ROOT, "data/venue-eligibility/venue-semantic-holdout.v7.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v7.json"), "utf8"));
  const benchmark = JSON.parse(readFileSync(join(ROOT, "data/venue-eligibility/venue-quality-benchmark.v3.json"), "utf8"));
  const audit = evaluateHoldout(evidence, plan, adjudication);
  const coverageBenchmark = evaluateCoverageBenchmark(manifest, benchmark);
  const output = { ...audit, coverageBenchmark };
  const path = join(ROOT, "data/venue-eligibility/venue-precision-audit.v7.json");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(output, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  process.stdout.write(`${JSON.stringify({ counts: audit.counts, explicitlyAdjudicated: audit.explicitlyAdjudicated, unevaluatedAsUncertain: audit.unevaluatedAsUncertain, conservativeWeightedPrecision: audit.conservativeWeightedPrecision, confidenceInterval95: audit.confidenceInterval95, targetAssessment: audit.targetAssessment, coverageBenchmark: { total: coverageBenchmark.total, present: coverageBenchmark.present, keep: coverageBenchmark.keep, missingAcquisitionGap: coverageBenchmark.missingAcquisitionGap, falseExclusionObserved: coverageBenchmark.falseExclusionObserved } }, null, 2)}\n`);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) run();
