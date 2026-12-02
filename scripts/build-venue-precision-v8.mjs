import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { venueEligibilityV3Checksum } from "./lib/venue-eligibility-manifest-v3.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const VENUE_ELIGIBILITY_V8_POLICY_VERSION = "2026-12-03.8-proposal";

function transitionMatrix(records, priorByVenue) {
  const values = ["keep", "review", "exclude"];
  const matrix = Object.fromEntries(values.map((from) => [from, Object.fromEntries(values.map((to) => [to, 0]))]));
  for (const record of records) matrix[priorByVenue.get(record.venueId)][record.decision] += 1;
  return matrix;
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

export function buildVenueEligibilityV8Manifest(v7Artifact, v2Artifact, benchmark, corrections, generatedAt) {
  if (corrections.policyVersion !== VENUE_ELIGIBILITY_V8_POLICY_VERSION) throw new Error("Venue v8 correction version mismatch.");
  const officialBenchmarkByQid = new Map(benchmark.japan.filter((record) => record.qid && record.evidenceUrl).map((record) => [record.qid, record]));
  const correctionByQid = new Map(corrections.records.map((record) => [record.qid, record]));
  const v7ByVenue = new Map(v7Artifact.records.map((record) => [record.venueId, record.decision]));
  const v2ByVenue = new Map(v2Artifact.records.map((record) => [record.venueId, record.decision]));
  const restored = [];
  const isolated = [];
  const records = v7Artifact.records.map((record) => {
    const benchmarkEvidence = record.qids.map((qid) => officialBenchmarkByQid.get(qid)).find(Boolean);
    const correction = record.qids.map((qid) => correctionByQid.get(qid)).find(Boolean);
    let next = record;
    if (benchmarkEvidence && record.decision !== "keep") {
      restored.push({ qid: benchmarkEvidence.qid, name: record.name, evidenceUrl: benchmarkEvidence.evidenceUrl });
      next = {
        ...record,
        decision: "keep",
        transition: `${record.decision}->keep`,
        transitionReason: "official_benchmark_eligibility_evidence",
        identityEvidence: "exact_qid",
        relevanceEvidence: "official_facility_benchmark",
        activityEvidence: "official_current_facility_evidence",
        confidence: "high",
        reasonCode: "official_benchmark_eligibility_evidence",
        evidenceUrls: [...new Set([...(record.evidenceUrls || []), benchmarkEvidence.evidenceUrl])],
      };
    }
    if (correction) {
      isolated.push({ qid: correction.qid, name: record.name, outcome: correction.outcome });
      next = {
        ...next,
        decision: "review",
        transition: `${record.decision}->review`,
        transitionReason: correction.outcome === "verified_false" ? "semantic_historical_signal" : "semantic_activity_unconfirmed",
        facilityCategory: correction.category,
        activityEvidence: correction.outcome === "verified_false" ? "official_closure_notice" : "current_operation_unconfirmed",
        confidence: correction.outcome === "verified_false" ? "high" : "low",
        reasonCode: correction.outcome === "verified_false" ? "semantic_historical_signal" : "semantic_activity_unconfirmed",
        evidenceUrls: correction.evidenceUrls,
      };
    }
    return next;
  }).sort((left, right) => left.venueId.localeCompare(right.venueId));
  if (records.length !== 4_946 || new Set(records.map((record) => record.venueId)).size !== records.length) throw new Error("Venue v8 manifest identity partition mismatch.");
  const counts = Object.fromEntries(["keep", "review", "exclude"].map((decision) => [decision, records.filter((record) => record.decision === decision).length]));
  const checksum = venueEligibilityV3Checksum(VENUE_ELIGIBILITY_V8_POLICY_VERSION, records);
  const summary = {
    policyVersion: VENUE_ELIGIBILITY_V8_POLICY_VERSION,
    generatedAt,
    total: records.length,
    counts,
    transitionFromV7: transitionMatrix(records, v7ByVenue),
    transitionFromV2: transitionMatrix(records, v2ByVenue),
    changedFromV7: records.filter((record) => v7ByVenue.get(record.venueId) !== record.decision).length,
    restoredByOfficialBenchmark: restored,
    isolatedBySemanticAdjudication: isolated,
    relationImpact: Object.fromEntries(["keep", "review", "exclude"].map((decision) => [decision, records.filter((record) => record.decision === decision && record.relationImpact.hasServiceProtection).length])),
    foreignKeyCount: v7Artifact.foreignKeys.length,
    foreignKeys: v7Artifact.foreignKeys.map((row) => `${row.table_name}.${row.column_name}`),
    ledgerForeignKeys: v7Artifact.foreignKeys.filter((row) => row.table_name === "venue_eligibility_decisions").map((row) => `${row.table_name}.${row.column_name}`),
    protectedRelationForeignKeyCount: v7Artifact.foreignKeys.filter((row) => row.table_name !== "venue_eligibility_decisions").length,
    integrity: {
      duplicateVenueIds: 0,
      missingDecisions: records.filter((record) => !record.decision).length,
      partitionMatchesTotal: Object.values(counts).reduce((sum, value) => sum + value, 0) === records.length,
      excludedWithServiceProtection: records.filter((record) => record.decision === "exclude" && record.relationImpact.hasServiceProtection).length,
    },
    checksum,
  };
  return { manifest: { policyVersion: VENUE_ELIGIBILITY_V8_POLICY_VERSION, generatedAt, records, checksum, samplingMetadata: v7Artifact.samplingMetadata }, summary };
}

function run() {
  const v7 = JSON.parse(readFileSync(join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v7.json"), "utf8"));
  const v2 = JSON.parse(readFileSync(join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v2.json"), "utf8"));
  const benchmark = JSON.parse(readFileSync(join(ROOT, "data/venue-eligibility/venue-quality-benchmark.v3.json"), "utf8"));
  const corrections = JSON.parse(readFileSync(join(ROOT, "data/venue-eligibility/venue-semantic-corrections.v8.json"), "utf8"));
  const { manifest, summary } = buildVenueEligibilityV8Manifest(v7, v2, benchmark, corrections, new Date().toISOString());
  if (summary.foreignKeyCount < 24 || summary.ledgerForeignKeys.length !== 1 || summary.integrity.excludedWithServiceProtection !== 0) throw new Error("Venue v8 safety guard failed.");
  writeJson(join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v8.json"), { target: v7.target, readOnly: true, foreignKeys: v7.foreignKeys, ...manifest });
  writeJson(join(ROOT, "data/venue-eligibility/venue-eligibility-summary.v8.json"), {
    ...summary,
    target: "Production read-only snapshot inherited from v4 generation",
    activeProductionPolicyUnchanged: "2026-12-01.2",
    activeProductionChecksumUnchanged: "8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416",
    humanOverrideContract: "Current human_override decisions are preserved by the transition RPC and are not replaced by manifest_backfill decisions.",
    privateArtifact: "artifacts/order3442/venue-eligibility-manifest.v8.json (Git-ignored)",
  });
  process.stdout.write(`${JSON.stringify({ policyVersion: manifest.policyVersion, total: summary.total, counts: summary.counts, changedFromV7: summary.changedFromV7, restored: summary.restoredByOfficialBenchmark.length, isolated: summary.isolatedBySemanticAdjudication.length, checksum: summary.checksum, foreignKeyCount: summary.foreignKeyCount }, null, 2)}\n`);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) run();
