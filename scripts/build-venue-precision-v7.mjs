import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { venueEligibilityV3Checksum } from "./lib/venue-eligibility-manifest-v3.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const VENUE_ELIGIBILITY_V7_POLICY_VERSION = "2026-12-01.7-proposal";

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

function transitionMatrix(records, priorByVenue) {
  const values = ["keep", "review", "exclude"];
  const matrix = Object.fromEntries(values.map((from) => [from, Object.fromEntries(values.map((to) => [to, 0]))]));
  for (const record of records) matrix[priorByVenue.get(record.venueId)][record.decision] += 1;
  return matrix;
}

export function buildVenueEligibilityV7Manifest(v6Artifact, v2Artifact, review, generatedAt) {
  if (review.policyVersion !== VENUE_ELIGIBILITY_V7_POLICY_VERSION) throw new Error("Development review policy version mismatch.");
  const semanticByQid = new Map(review.records.map((record) => [record.qid, record]));
  const v6ByVenue = new Map(v6Artifact.records.map((record) => [record.venueId, record.decision]));
  const v2ByVenue = new Map(v2Artifact.records.map((record) => [record.venueId, record.decision]));
  const records = v6Artifact.records.map((record) => {
    const semantic = record.qids.map((qid) => semanticByQid.get(qid)).find(Boolean);
    if (!semantic) return record;
    return { ...record, decision: "review", transition: `${record.decision}->review`, transitionReason: "semantic_historical_signal", facilityCategory: semantic.category, activityEvidence: "official_closure_notice", confidence: "high", reasonCode: "semantic_historical_signal", evidenceUrls: semantic.evidenceUrls };
  }).sort((left, right) => left.venueId.localeCompare(right.venueId));
  if (records.length !== 4_946 || new Set(records.map((record) => record.venueId)).size !== records.length) throw new Error("Venue v7 manifest identity partition mismatch.");
  const counts = { keep: 0, review: 0, exclude: 0 };
  for (const record of records) counts[record.decision] += 1;
  const checksum = venueEligibilityV3Checksum(VENUE_ELIGIBILITY_V7_POLICY_VERSION, records);
  const summary = {
    policyVersion: VENUE_ELIGIBILITY_V7_POLICY_VERSION, generatedAt, total: records.length, counts,
    transitionFromV6: transitionMatrix(records, v6ByVenue), transitionFromV2: transitionMatrix(records, v2ByVenue),
    changedFromV6: records.filter((record) => v6ByVenue.get(record.venueId) !== record.decision).length,
    relationImpact: Object.fromEntries(["keep", "review", "exclude"].map((decision) => [decision, records.filter((record) => record.decision === decision && record.relationImpact.hasServiceProtection).length])),
    foreignKeyCount: v6Artifact.foreignKeys.length,
    foreignKeys: v6Artifact.foreignKeys.map((row) => `${row.table_name}.${row.column_name}`),
    integrity: { duplicateVenueIds: 0, missingDecisions: records.filter((record) => !record.decision).length, partitionMatchesTotal: Object.values(counts).reduce((sum, value) => sum + value, 0) === records.length, excludedWithServiceProtection: records.filter((record) => record.decision === "exclude" && record.relationImpact.hasServiceProtection).length },
    checksum,
  };
  return { manifest: { policyVersion: VENUE_ELIGIBILITY_V7_POLICY_VERSION, generatedAt, records, checksum, samplingMetadata: v6Artifact.samplingMetadata }, summary };
}

function run() {
  const v6 = JSON.parse(readFileSync(join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v6.json"), "utf8"));
  const v2 = JSON.parse(readFileSync(join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v2.json"), "utf8"));
  const review = JSON.parse(readFileSync(join(ROOT, "data/venue-eligibility/venue-semantic-development.v7.json"), "utf8"));
  const { manifest, summary } = buildVenueEligibilityV7Manifest(v6, v2, review, new Date().toISOString());
  if (summary.foreignKeyCount !== 24 || summary.integrity.excludedWithServiceProtection !== 0) throw new Error("Venue v7 safety guard failed.");
  writeJson(join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v7.json"), { target: v6.target, readOnly: true, foreignKeys: v6.foreignKeys, ...manifest });
  writeJson(join(ROOT, "data/venue-eligibility/venue-eligibility-summary.v7.json"), { ...summary, target: "Production read-only snapshot inherited from v4 generation", activeProductionPolicyUnchanged: "2026-12-01.2", activeProductionChecksumUnchanged: "8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416", sourceManifestsPreserved: ["2026-12-01.3-proposal", "2026-12-01.4-proposal", "2026-12-01.5-proposal", "2026-12-01.6-proposal"], privateArtifact: "artifacts/order3442/venue-eligibility-manifest.v7.json (Git-ignored)" });
  process.stdout.write(`${JSON.stringify({ policyVersion: manifest.policyVersion, total: summary.total, counts: summary.counts, transitionFromV2: summary.transitionFromV2, checksum: summary.checksum, foreignKeyCount: summary.foreignKeyCount }, null, 2)}\n`);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) run();
