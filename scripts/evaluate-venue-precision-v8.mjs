import { readFileSync, writeFileSync } from "node:fs";
import { evaluateCoverageBenchmark } from "./evaluate-venue-precision-v7.mjs";
import { macroRegion } from "./select-venue-precision-v4-holdout.mjs";

function run() {
  const manifest = JSON.parse(readFileSync("artifacts/order3442/venue-eligibility-manifest.v8.json", "utf8"));
  const benchmark = JSON.parse(readFileSync("data/venue-eligibility/venue-quality-benchmark.v3.json", "utf8"));
  const v7Audit = JSON.parse(readFileSync("data/venue-eligibility/venue-precision-audit.v7.json", "utf8"));
  const v7Sample = JSON.parse(readFileSync("artifacts/order3442/venue-precision-holdout.v7.json", "utf8"));
  const coverageBenchmark = evaluateCoverageBenchmark(manifest, benchmark);
  const geography = v7Sample.selected.map((record) => macroRegion(record.regionSource));
  const geographyCounts = Object.fromEntries([...new Set(geography)].sort().map((region) => [region, geography.filter((value) => value === region).length]));
  const knownDefectQids = ["Q141430116", "Q17190581", "Q109364231", "Q11464085"];
  const recordsByQid = new Map(manifest.records.flatMap((record) => record.qids.map((qid) => [qid, record])));
  const output = {
    policyVersion: manifest.policyVersion,
    manifestChecksum: manifest.checksum,
    evaluatedAt: "2026-12-03",
    productionApplicability: "hold",
    holdReason: "The corrected frozen v7 holdout has only seven explicit semantic adjudications. Unevaluated records count as uncertain, and the policy-development sample cannot independently validate v8 after its outcomes informed v8 corrections.",
    precision: {
      source: "Corrected frozen v7 holdout; diagnostic only for v8, not an independent v8 holdout.",
      explicitlyAdjudicated: v7Audit.explicitlyAdjudicated,
      unevaluatedAsUncertain: v7Audit.unevaluatedAsUncertain,
      conservativeWeightedPrecision: v7Audit.conservativeWeightedPrecision,
      confidenceInterval95: v7Audit.confidenceInterval95,
      target: 0.95,
      targetProven: false,
    },
    coverageBenchmark,
    geography: {
      sampleSize: geography.length,
      counts: geographyCounts,
      unknown: geographyCounts.unknown || 0,
      nationwideRepresentativenessProven: false,
      note: "Only unambiguous municipality or prefecture evidence was mapped; generic locality labels remain unknown.",
    },
    knownDefects: knownDefectQids.map((qid) => ({ qid, decision: recordsByQid.get(qid)?.decision || "missing" })),
    independentValidationRequired: true,
  };
  writeFileSync("data/venue-eligibility/venue-precision-audit.v8.json", `${JSON.stringify(output, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  process.stdout.write(`${JSON.stringify({ productionApplicability: output.productionApplicability, precision: output.precision, coverage: { total: coverageBenchmark.total, present: coverageBenchmark.present, keep: coverageBenchmark.keep, missingAcquisitionGap: coverageBenchmark.missingAcquisitionGap, falseExclusionObserved: coverageBenchmark.falseExclusionObserved }, geography: output.geography, knownDefects: output.knownDefects }, null, 2)}\n`);
}

run();
