import { readFileSync, writeFileSync } from "node:fs";
import { evaluateCoverageBenchmark } from "./evaluate-venue-precision-v7.mjs";
import { evaluateV8IndependentVerification } from "./lib/venue-precision-v8-independent.mjs";

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

function buildDevelopmentCensus(manifest, semanticReview, benchmark) {
  const keepByQid = new Map(manifest.records
    .filter((record) => record.decision === "keep")
    .flatMap((record) => record.qids.map((qid) => [qid, record])));
  const records = new Map();
  for (const record of semanticReview.records.filter((record) => record.outcome === "verified_correct" && keepByQid.has(record.qid))) {
    records.set(record.qid, {
      qid: record.qid,
      name: keepByQid.get(record.qid).name,
      evidenceUrls: record.evidenceUrls,
      rationale: record.rationale,
      evidenceCheckedDate: "2026-12-01",
      outcome: "verified_correct",
      sourceDomain: "explicit_semantic_policy_development",
    });
  }
  for (const record of benchmark.japan.filter((record) => record.qid && record.evidenceUrl && keepByQid.has(record.qid))) {
    if (records.has(record.qid)) continue;
    records.set(record.qid, {
      qid: record.qid,
      name: keepByQid.get(record.qid).name,
      evidenceUrls: [record.evidenceUrl],
      rationale: `${record.name} was individually retained from the official coverage benchmark; the linked facility source confirms the institution used for the eligibility decision.`,
      evidenceCheckedDate: "2026-12-01",
      outcome: "verified_correct",
      sourceDomain: "official_coverage_policy_development",
    });
  }
  return {
    policyVersion: manifest.policyVersion,
    manifestChecksum: manifest.checksum,
    independentHoldoutObservation: false,
    rationale: "These facility identities informed policy development or coverage correction. They are retained as a separately evidenced census domain and are not reused as independent holdout observations.",
    records: [...records.values()].sort((left, right) => left.qid.localeCompare(right.qid)),
  };
}

function run() {
  const manifest = readJson("artifacts/order3442/venue-eligibility-manifest.v8.json");
  const summary = readJson("data/venue-eligibility/venue-eligibility-summary.v8.json");
  const plan = readJson("data/venue-eligibility/venue-precision-holdout-plan.v8.json");
  const packet = readJson("artifacts/order3442/venue-precision-holdout.v8.json");
  const benchmark = readJson("data/venue-eligibility/venue-quality-benchmark.v3.json");
  const semanticReview = readJson("data/venue-eligibility/venue-semantic-review.v4.json");
  const batches = [1, 2, 3].map((batch) => readJson(`data/venue-eligibility/venue-independent-verification-v8.batch-${batch}.json`));
  const developmentCensus = buildDevelopmentCensus(manifest, semanticReview, benchmark);
  const coverageBenchmark = evaluateCoverageBenchmark(manifest, benchmark);
  const audit = evaluateV8IndependentVerification({ packet, plan, batches, developmentCensus, coverageBenchmark, manifestSummary: summary });
  const evidence = {
    policyVersion: manifest.policyVersion,
    manifestChecksum: manifest.checksum,
    checkedAt: "2026-12-03",
    sourcePriority: ["official facility", "municipality or operator", "official collection or exhibition", "trusted art institution", "independent corroboration"],
    genericRationaleAllowed: false,
    productionUuidIncluded: false,
    records: audit.records,
  };
  const output = {
    ...audit,
    productionApplicability: audit.targetAssessment.productionRolloutGatePass ? "pass" : "hold",
    coverageBenchmark,
    knownDefects: {
      chikuyoteiKept: manifest.records.some((record) => record.decision === "keep" && record.qids.includes("Q18337304")),
      unconditionalTreasureHallKeep: manifest.records.some((record) => record.decision === "keep" && record.reasonCode === "treasure_hall"),
      unconditionalArchaeologyKeep: manifest.records.some((record) => record.decision === "keep" && record.reasonCode === "archaeology_history"),
      correctedQids: ["Q141430116", "Q17190581", "Q109364231", "Q11464085"].map((qid) => ({
        qid,
        decision: manifest.records.find((record) => record.qids.includes(qid))?.decision || "missing",
      })),
    },
    relationSafety: {
      venueForeignKeys: summary.foreignKeyCount,
      protectedRelationForeignKeys: summary.protectedRelationForeignKeyCount,
      excludedWithServiceProtection: summary.integrity.excludedWithServiceProtection,
    },
    developmentCensusSummary: {
      count: developmentCensus.records.length,
      independentHoldoutObservation: false,
    },
  };
  writeJson("data/venue-eligibility/venue-development-census.v8.json", developmentCensus);
  writeJson("data/venue-eligibility/venue-independent-verification.v8.json", evidence);
  writeJson("data/venue-eligibility/venue-precision-audit.v8.json", output);
  process.stdout.write(`${JSON.stringify({
    productionApplicability: output.productionApplicability,
    population: output.population,
    counts: output.counts,
    conservativeIndependentPrecision: output.conservativeIndependentPrecision,
    independentConfidenceInterval95: output.independentConfidenceInterval95,
    fullPopulationProjection: output.fullPopulationProjection,
    targetAssessment: output.targetAssessment,
    coverage: {
      present: coverageBenchmark.present,
      keep: coverageBenchmark.keep,
      missingAcquisitionGap: coverageBenchmark.missingAcquisitionGap,
      falseExclusionObserved: coverageBenchmark.falseExclusionObserved,
    },
  }, null, 2)}\n`);
}

run();
