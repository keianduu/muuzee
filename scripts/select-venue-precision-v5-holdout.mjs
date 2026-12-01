import { readFileSync, writeFileSync } from "node:fs";
import { selectHoldout } from "./select-venue-precision-v4-holdout.mjs";

const manifest = JSON.parse(readFileSync("artifacts/order3442/venue-eligibility-manifest.v5.json", "utf8"));
const existing = JSON.parse(readFileSync("data/venue-eligibility/venue-semantic-review.v4.json", "utf8"));
const development = JSON.parse(readFileSync("data/venue-eligibility/venue-semantic-development.v5.json", "utf8"));
const v4Pilot = JSON.parse(readFileSync("artifacts/order3442/venue-precision-holdout.v4.json", "utf8"));
const exclusion = {
  records: [
    ...existing.records,
    ...development.records,
    ...v4Pilot.selected.flatMap((record) => record.qids.map((qid) => ({ qid }))),
  ],
};
const seed = "order3442-phase-c2-final-independent-holdout-v5-2026-12-01";
const result = selectHoldout(manifest, exclusion, 100, seed);
const methodology = {
  policyVersion: manifest.policyVersion,
  manifestChecksum: manifest.checksum,
  randomSeed: seed,
  sampleSize: result.selected.length,
  samplingFrame: "Manifest v5 Keep after policy freeze, excluding Phase C.1 adjudication and the full v4 policy-development pilot",
  dimensions: ["facility category", "Japanese macro-region", "evidence strength"],
  allocation: "Every non-empty stratum receives at least one record; remaining slots use proportional allocation without replacement.",
  selection: "Deterministic SHA-256 seeded ordering within each stratum",
  estimator: "Stratum-weighted estimate; Uncertain and identity mismatch are incorrect in the conservative estimate.",
};
const privateResult = { methodology, ...result };
writeFileSync("artifacts/order3442/venue-precision-holdout.v5.json", `${JSON.stringify(privateResult, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
writeFileSync("data/venue-eligibility/venue-precision-holdout-plan.v5.json", `${JSON.stringify({
  methodology,
  populationSize: result.populationSize,
  excludedExistingAdjudicationCount: result.excludedExistingAdjudicationCount,
  populationByStratum: result.populationByStratum,
  allocation: result.allocation,
  selectedSampleIds: result.selected.map((record) => record.sampleId),
  privatePacket: "artifacts/order3442/venue-precision-holdout.v5.json (Git-ignored)",
}, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
process.stdout.write(`${JSON.stringify({
  policyVersion: manifest.policyVersion,
  manifestChecksum: manifest.checksum,
  populationSize: result.populationSize,
  excludedExistingAdjudicationCount: result.excludedExistingAdjudicationCount,
  stratumCount: Object.keys(result.populationByStratum).length,
  sampleSize: result.selected.length,
}, null, 2)}\n`);
