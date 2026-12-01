import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { venueEligibilityV3Checksum } from "./lib/venue-eligibility-manifest-v3.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const V4_ARTIFACT = join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v4.json");
const DEVELOPMENT_REVIEW = join(ROOT, "data/venue-eligibility/venue-semantic-development.v5.json");
const PRIVATE_ARTIFACT = join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v5.json");
const PUBLIC_SUMMARY = join(ROOT, "data/venue-eligibility/venue-eligibility-summary.v5.json");

export const VENUE_ELIGIBILITY_V5_POLICY_VERSION = "2026-12-01.5-proposal";

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

function applyDevelopmentDecision(record, semantic) {
  return {
    ...record,
    decision: semantic.decision,
    transition: record.previousDecision ? `${record.previousDecision}->${semantic.decision}` : `new->${semantic.decision}`,
    transitionReason: semantic.outcome === "identity_mismatch" ? "semantic_identity_mismatch" : "semantic_historical_signal",
    facilityCategory: semantic.category,
    identityEvidence: "official_facility",
    relevanceEvidence: semantic.outcome === "identity_mismatch" ? "official_registry" : record.relevanceEvidence,
    activityEvidence: "missing",
    confidence: "high",
    reasonCode: semantic.outcome === "identity_mismatch" ? "semantic_identity_mismatch" : "semantic_historical_signal",
    evidenceUrls: semantic.evidenceUrls,
  };
}

function transitionMatrix(records, priorByVenue) {
  const values = ["keep", "review", "exclude"];
  const matrix = Object.fromEntries(values.map((from) => [from, Object.fromEntries(values.map((to) => [to, 0]))]));
  for (const record of records) matrix[priorByVenue.get(record.venueId)][record.decision] += 1;
  return matrix;
}

export function buildVenueEligibilityV5Manifest(v4Artifact, developmentReview, generatedAt) {
  if (developmentReview.policyVersion !== VENUE_ELIGIBILITY_V5_POLICY_VERSION) throw new Error("Development review policy version mismatch.");
  const semanticByQid = new Map(developmentReview.records.map((record) => [record.qid, record]));
  const priorByVenue = new Map(v4Artifact.records.map((record) => [record.venueId, record.decision]));
  const records = v4Artifact.records.map((record) => {
    const semantic = record.qids.map((qid) => semanticByQid.get(qid)).find(Boolean);
    if (semantic) return applyDevelopmentDecision(record, semantic);
    if (record.decision === "keep" && !record.officialUrl && !(record.evidenceUrls || []).length) {
      return {
        ...record,
        decision: "review",
        transition: record.previousDecision ? `${record.previousDecision}->review` : "new->review",
        transitionReason: "official_activity_evidence_required",
        activityEvidence: "missing",
        confidence: "medium",
        reasonCode: "official_activity_evidence_required",
      };
    }
    return record;
  }).sort((left, right) => left.venueId.localeCompare(right.venueId));
  if (records.length !== v4Artifact.records.length || new Set(records.map((record) => record.venueId)).size !== records.length) {
    throw new Error("Venue v5 manifest identity partition mismatch.");
  }
  const counts = { keep: 0, review: 0, exclude: 0 };
  const reasonCounts = {};
  const categories = {};
  for (const record of records) {
    counts[record.decision] += 1;
    reasonCounts[record.reasonCode] = (reasonCounts[record.reasonCode] || 0) + 1;
    categories[record.facilityCategory] = (categories[record.facilityCategory] || 0) + 1;
  }
  const checksum = venueEligibilityV3Checksum(VENUE_ELIGIBILITY_V5_POLICY_VERSION, records);
  const excludedWithServiceProtection = records.filter((record) => record.decision === "exclude" && record.relationImpact.hasServiceProtection).length;
  return {
    manifest: {
      policyVersion: VENUE_ELIGIBILITY_V5_POLICY_VERSION,
      generatedAt,
      records,
      checksum,
      samplingMetadata: v4Artifact.samplingMetadata,
    },
    summary: {
      policyVersion: VENUE_ELIGIBILITY_V5_POLICY_VERSION,
      generatedAt,
      total: records.length,
      counts,
      reasonCounts,
      categories,
      transitionFromV4: transitionMatrix(records, priorByVenue),
      changedFromV4: records.filter((record) => priorByVenue.get(record.venueId) !== record.decision).length,
      relationImpact: Object.fromEntries(["keep", "review", "exclude"].map((decision) => [
        decision,
        records.filter((record) => record.decision === decision && record.relationImpact.hasServiceProtection).length,
      ])),
      foreignKeyCount: v4Artifact.foreignKeys.length,
      foreignKeys: v4Artifact.foreignKeys.map((row) => `${row.table_name}.${row.column_name}`),
      integrity: {
        duplicateVenueIds: 0,
        missingDecisions: records.filter((record) => !record.decision).length,
        partitionMatchesTotal: Object.values(counts).reduce((sum, value) => sum + value, 0) === records.length,
        excludedWithServiceProtection,
      },
      checksum,
    },
  };
}

function run() {
  const v4Artifact = JSON.parse(readFileSync(V4_ARTIFACT, "utf8"));
  const developmentReview = JSON.parse(readFileSync(DEVELOPMENT_REVIEW, "utf8"));
  const { manifest, summary } = buildVenueEligibilityV5Manifest(v4Artifact, developmentReview, new Date().toISOString());
  if (summary.total !== 4_946 || summary.foreignKeyCount !== 24) throw new Error("Venue v5 Production snapshot guard failed.");
  writeJson(PRIVATE_ARTIFACT, {
    target: v4Artifact.target,
    readOnly: true,
    foreignKeys: v4Artifact.foreignKeys,
    ...manifest,
  });
  writeJson(PUBLIC_SUMMARY, {
    ...summary,
    target: "Production read-only snapshot inherited from v4 generation",
    activeProductionPolicyUnchanged: "2026-12-01.2",
    activeProductionChecksumUnchanged: "8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416",
    sourceManifestsPreserved: ["2026-12-01.3-proposal", "2026-12-01.4-proposal"],
    privateArtifact: "artifacts/order3442/venue-eligibility-manifest.v5.json (Git-ignored)",
  });
  process.stdout.write(`${JSON.stringify({
    policyVersion: manifest.policyVersion,
    total: summary.total,
    counts: summary.counts,
    transitionFromV4: summary.transitionFromV4,
    checksum: summary.checksum,
    foreignKeyCount: summary.foreignKeyCount,
  }, null, 2)}\n`);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) run();
