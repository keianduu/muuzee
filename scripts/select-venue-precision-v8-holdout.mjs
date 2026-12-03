import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const V8_HOLDOUT_SEED = "order3442-phase-c4-independent-v8-2026-12-03";
export const V8_HOLDOUT_SIZE = 150;

function qidsFrom(value) {
  if (Array.isArray(value?.records)) return value.records.flatMap((record) => [record.qid, ...(record.qids || [])]).filter(Boolean);
  if (Array.isArray(value?.japan)) return value.japan.flatMap((record) => [record.qid, ...(record.qids || [])]).filter(Boolean);
  return [];
}

function stableIdentity(record) {
  if (!Array.isArray(record.qids) || record.qids.length === 0) throw new Error(`Keep record lacks a stable QID: ${record.name}`);
  return [...record.qids].sort().join("|");
}

function hash(seed, identity) {
  return createHash("sha256").update(`${seed}:${identity}`).digest("hex");
}

function countBy(records, field) {
  return Object.fromEntries([...new Set(records.map((record) => record[field] || "unknown"))]
    .sort()
    .map((value) => [value, records.filter((record) => (record[field] || "unknown") === value).length]));
}

export function selectV8IndependentHoldout({ manifest, exclusions, sampleSize = V8_HOLDOUT_SIZE, seed = V8_HOLDOUT_SEED }) {
  if (manifest.policyVersion !== "2026-12-03.8-proposal") throw new Error("Unexpected Venue policy version.");
  if (manifest.checksum !== "0e9533a2b1fe00a0802cfa0e29e51f23377dd35078ea9749e2c44c144ba4cca6") throw new Error("Unexpected Venue v8 checksum.");
  const keep = manifest.records.filter((record) => record.decision === "keep");
  if (keep.length !== 611) throw new Error("Unexpected Venue v8 Keep population.");
  const excludedQids = new Set(exclusions.flatMap(qidsFrom));
  const developmentCases = keep.filter((record) => record.qids.some((qid) => excludedQids.has(qid)));
  const frame = keep.filter((record) => !record.qids.some((qid) => excludedQids.has(qid)));
  if (sampleSize > frame.length) throw new Error("Requested sample exceeds the sampling frame.");
  const metadataByVenue = new Map((manifest.samplingMetadata || []).map((record) => [record.venueId, record]));
  const selectedRecords = [...frame]
    .sort((left, right) => hash(seed, stableIdentity(left)).localeCompare(hash(seed, stableIdentity(right))))
    .slice(0, sampleSize);
  const selectionProbability = sampleSize / frame.length;
  const selected = selectedRecords.map((record) => {
    const metadata = metadataByVenue.get(record.venueId) || {};
    const identity = stableIdentity(record);
    return {
      sampleId: hash(seed, identity).slice(0, 16),
      qids: [...record.qids].sort(),
      name: record.name,
      nameEn: record.nameEn,
      officialUrl: record.officialUrl,
      existingEvidenceUrls: record.evidenceUrls || [],
      countryCode: record.countryCode,
      locationEvidence: {
        region: metadata.region || null,
        prefecture: metadata.prefecture || null,
        city: metadata.city || null,
      },
      facilityCategory: record.facilityCategory,
      directTypeIds: record.directTypeIds,
      selectionProbability,
      samplingWeight: 1 / selectionProbability,
    };
  });
  return {
    populationSize: keep.length,
    developmentCaseCount: developmentCases.length,
    samplingFrameSize: frame.length,
    sampleSize: selected.length,
    selectionProbability,
    populationByFacilityCategory: countBy(frame, "facilityCategory"),
    populationByGeographicScope: countBy(frame, "geographicScope"),
    excludedDevelopmentQids: developmentCases.flatMap((record) => record.qids).sort(),
    selected,
  };
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

function run() {
  const manifest = JSON.parse(readFileSync(join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v8.json"), "utf8"));
  const exclusionPaths = [
    "data/venue-eligibility/venue-semantic-review.v4.json",
    "data/venue-eligibility/venue-semantic-development.v5.json",
    "data/venue-eligibility/venue-semantic-development.v6.json",
    "data/venue-eligibility/venue-semantic-development.v7.json",
    "data/venue-eligibility/venue-semantic-corrections.v8.json",
    "data/venue-eligibility/venue-quality-benchmark.v3.json",
  ];
  const exclusions = exclusionPaths.map((path) => JSON.parse(readFileSync(join(ROOT, path), "utf8")));
  const result = selectV8IndependentHoldout({ manifest, exclusions });
  const methodology = {
    policyVersion: manifest.policyVersion,
    manifestChecksum: manifest.checksum,
    randomSeed: V8_HOLDOUT_SEED,
    samplingFrame: "Manifest v8 Keep records excluding facility identities used in semantic policy development, explicit v8 correction, or the official coverage benchmark.",
    developmentCaseTreatment: "The excluded development cases form a separately adjudicated census domain and are never counted as independent holdout observations.",
    samplingMethod: "Simple random sample without replacement using deterministic SHA-256 ordering of stable QID identity.",
    selectionProbability: result.selectionProbability,
    estimator: "Wilson score interval for the independent SRS domain; uncertain and identity mismatch count as incorrect. The 611-record full-population projection reports the development census and independent sample domains separately.",
  };
  writeJson(join(ROOT, "artifacts/order3442/venue-precision-holdout.v8.json"), { methodology, ...result });
  writeJson(join(ROOT, "data/venue-eligibility/venue-precision-holdout-plan.v8.json"), {
    methodology,
    populationSize: result.populationSize,
    developmentCaseCount: result.developmentCaseCount,
    samplingFrameSize: result.samplingFrameSize,
    sampleSize: result.sampleSize,
    populationByFacilityCategory: result.populationByFacilityCategory,
    populationByGeographicScope: result.populationByGeographicScope,
    selectedSampleIds: result.selected.map((record) => record.sampleId),
    privatePacket: "artifacts/order3442/venue-precision-holdout.v8.json (Git-ignored; contains no Production UUID)",
  });
  process.stdout.write(`${JSON.stringify({
    policyVersion: manifest.policyVersion,
    manifestChecksum: manifest.checksum,
    populationSize: result.populationSize,
    developmentCaseCount: result.developmentCaseCount,
    samplingFrameSize: result.samplingFrameSize,
    sampleSize: result.sampleSize,
    selectionProbability: result.selectionProbability,
  }, null, 2)}\n`);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) run();
