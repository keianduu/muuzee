import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { venueEligibilityV3Checksum } from "./lib/venue-eligibility-manifest-v3.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const VENUE_ELIGIBILITY_V10_POLICY_VERSION = "2026-12-03.10";
const V9_POLICY_VERSION = "2026-12-03.9-proposal";
const V9_CHECKSUM = "e3d3f2da37e93288e9e335eddae0d51bcd63b0a84c81a813e3656a312ad501f5";
const FAN_QID = "Q48750098";
const FAN_CENSUS_ID = "879448060a63957b";
const SAMPLE_SEED = "order3442-phase-d-spot-check-v9";
const MAX_CORRECTIONS = 10;

const FAN_EVIDENCE_URLS = [
  "https://fanmuseum.jp/",
  "https://museums.yamato-kenkou.com/okayama/fan-museum/",
  "https://note.com/mzypzy189/n/nccf07f204090",
  "https://artscape.jp/museum/3291/",
];

function readJson(path) {
  return JSON.parse(readFileSync(join(ROOT, path), "utf8"));
}

function writeJson(path, value) {
  const target = join(ROOT, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

function sampleScore(censusId) {
  return createHash("sha256").update(`${SAMPLE_SEED}:${censusId}`).digest("hex");
}

function counts(records) {
  return Object.fromEntries(["keep", "review", "exclude"].map((decision) => [
    decision,
    records.filter((record) => record.decision === decision).length,
  ]));
}

function transitionMatrix(records, priorByVenue) {
  const values = ["keep", "review", "exclude"];
  const matrix = Object.fromEntries(values.map((from) => [from, Object.fromEntries(values.map((to) => [to, 0]))]));
  for (const record of records) matrix[priorByVenue.get(record.venueId)][record.decision] += 1;
  return matrix;
}

export function buildVenueEligibilityV10({ v9Manifest, v9Summary, v9Census, generatedAt }) {
  if (v9Manifest.policyVersion !== V9_POLICY_VERSION || v9Manifest.checksum !== V9_CHECKSUM) throw new Error("Frozen v9 manifest identity mismatch");
  if (v9Summary.policyVersion !== V9_POLICY_VERSION || v9Summary.checksum !== V9_CHECKSUM) throw new Error("Frozen v9 summary identity mismatch");
  if (v9Manifest.records.length !== 4_946 || v9Summary.counts.keep !== 570 || v9Summary.counts.review !== 3_777 || v9Summary.counts.exclude !== 599) {
    throw new Error("Frozen v9 partition mismatch");
  }

  const fanMatches = v9Manifest.records.filter((record) => record.qids.includes(FAN_QID));
  if (fanMatches.length !== 1 || fanMatches[0].decision !== "keep" || fanMatches[0].relationImpact.hasServiceProtection) {
    throw new Error("FAN bounded correction precondition mismatch");
  }
  const priorByVenue = new Map(v9Manifest.records.map((record) => [record.venueId, record.decision]));
  const records = v9Manifest.records.map((record) => record.qids.includes(FAN_QID) ? {
    ...record,
    decision: "review",
    transition: "keep->review",
    transitionReason: "phase_d2_current_operation_unconfirmed",
    activityEvidence: "current_operation_unconfirmed",
    confidence: "low",
    reasonCode: "current_operation_unconfirmed",
    evidenceUrls: FAN_EVIDENCE_URLS,
  } : record).sort((left, right) => left.venueId.localeCompare(right.venueId));

  const changed = records.filter((record) => priorByVenue.get(record.venueId) !== record.decision);
  if (changed.length < 1 || changed.length > MAX_CORRECTIONS || changed.some((record) => priorByVenue.get(record.venueId) !== "keep" || record.decision !== "review")) {
    throw new Error("Phase D.2 bounded correction envelope exceeded");
  }
  if (records.some((record) => record.decision === "exclude" && record.relationImpact.hasServiceProtection)) {
    throw new Error("Venue v10 excludes a protected relation");
  }

  const finalCounts = counts(records);
  if (finalCounts.keep !== 569 || finalCounts.review !== 3_778 || finalCounts.exclude !== 599) throw new Error("Venue v10 expected partition mismatch");
  const checksum = venueEligibilityV3Checksum(VENUE_ELIGIBILITY_V10_POLICY_VERSION, records);
  const manifest = {
    ...v9Manifest,
    policyVersion: VENUE_ELIGIBILITY_V10_POLICY_VERSION,
    generatedAt,
    records,
    checksum,
  };

  const censusRecords = v9Census.records.map((record) => record.censusId === FAN_CENSUS_ID ? {
    ...record,
    activityResult: "unknown",
    evidenceUrls: FAN_EVIDENCE_URLS,
    rationale: "FAN美術館の施設Identityと美術展示機能は確認できるが、2023年9月10日以降の無期限休館が報告され、旧公式domainは無関係な内容へ転用されている。2026年12月3日時点で営業再開を示す確実なEvidenceを確認できないためReviewへ隔離する。",
    outcome: "uncertain",
    evidenceCheckedDate: "2026-12-03",
    evidenceOrigin: "phase_d2_bounded_correction",
  } : record).sort((left, right) => left.censusId.localeCompare(right.censusId));
  const censusFan = censusRecords.filter((record) => record.censusId === FAN_CENSUS_ID);
  if (censusFan.length !== 1 || censusFan[0].outcome !== "uncertain") throw new Error("FAN census correction mismatch");
  const outcomeCounts = Object.fromEntries(["verified_correct", "verified_false", "identity_mismatch", "uncertain"].map((outcome) => [
    outcome,
    censusRecords.filter((record) => record.outcome === outcome).length,
  ]));
  const census = {
    ...v9Census,
    policyVersion: VENUE_ELIGIBILITY_V10_POLICY_VERSION,
    sourcePolicyVersion: V9_POLICY_VERSION,
    sourceManifestChecksum: V9_CHECKSUM,
    generatedAt,
    outcomeCounts,
    evidenceOrigins: {
      ...v9Census.evidenceOrigins,
      phaseC5NewResearch: v9Census.evidenceOrigins.phaseC5NewResearch - 1,
      phaseD2BoundedCorrection: 1,
    },
    records: censusRecords,
  };

  const eligibleSample = v9Census.records
    .filter((record) => record.evidenceOrigin === "phase_c5_new_research" && record.outcome === "verified_correct")
    .sort((left, right) => sampleScore(left.censusId).localeCompare(sampleScore(right.censusId)))
    .slice(0, 20);
  if (eligibleSample.length !== 20 || !eligibleSample.some((record) => record.censusId === FAN_CENSUS_ID)) throw new Error("Phase D deterministic sample mismatch");
  const spotCheck = {
    policyVersion: VENUE_ELIGIBILITY_V10_POLICY_VERSION,
    generatedAt,
    method: "same_deterministic_phase_d_sample",
    seed: SAMPLE_SEED,
    sampleSize: 20,
    statisticalClaim: "none",
    results: eligibleSample.map((record) => ({
      censusId: record.censusId,
      qids: record.qids,
      name: record.name,
      result: record.censusId === FAN_CENSUS_ID ? "corrected_keep_to_review" : "verified_keep_reused",
      evidenceUrls: record.censusId === FAN_CENSUS_ID ? FAN_EVIDENCE_URLS : record.evidenceUrls,
      reason: record.censusId === FAN_CENSUS_ID
        ? "Current operation remains unconfirmed after an unbounded closure; the former official domain is repurposed."
        : "Phase D facility-level Evidence recheck found no identity, relevance, or current-operation defect.",
    })),
    corrections: {
      approvedMaximum: MAX_CORRECTIONS,
      actual: changed.length,
      keepToReview: changed.map((record) => ({ qids: record.qids, name: record.name, reasonCode: record.reasonCode })),
    },
  };

  const summary = {
    policyVersion: VENUE_ELIGIBILITY_V10_POLICY_VERSION,
    generatedAt,
    total: records.length,
    counts: finalCounts,
    transitionFromV9: transitionMatrix(records, priorByVenue),
    changedFromV9: changed.length,
    exactIdentityDelta: changed.map((record) => ({ qids: record.qids, name: record.name, from: "keep", to: "review", reasonCode: record.reasonCode })),
    censusOutcomeCounts: outcomeCounts,
    evidenceCoverage: census.evidenceCoverage,
    coverageBenchmark: v9Summary.coverageBenchmark,
    relationImpact: Object.fromEntries(["keep", "review", "exclude"].map((decision) => [
      decision,
      records.filter((record) => record.decision === decision && record.relationImpact.hasServiceProtection).length,
    ])),
    foreignKeyCount: v9Manifest.foreignKeys.length,
    protectedRelationForeignKeyCount: v9Manifest.foreignKeys.filter((row) => row.table_name !== "venue_eligibility_decisions").length,
    integrity: {
      duplicateVenueIds: records.length - new Set(records.map((record) => record.venueId)).size,
      missingDecisions: records.filter((record) => !record.decision).length,
      partitionMatchesTotal: Object.values(finalCounts).reduce((sum, value) => sum + value, 0) === records.length,
      excludedWithServiceProtection: records.filter((record) => record.decision === "exclude" && record.relationImpact.hasServiceProtection).length,
    },
    checksum,
    previousPolicy: "2026-12-01.2",
    previousChecksum: "8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416",
    privateArtifact: "artifacts/order3442/venue-eligibility-manifest.v10.json (Git-ignored)",
  };
  return { manifest, census, spotCheck, summary };
}

function run() {
  const result = buildVenueEligibilityV10({
    v9Manifest: readJson("artifacts/order3442/venue-eligibility-manifest.v9.json"),
    v9Summary: readJson("data/venue-eligibility/venue-eligibility-summary.v9.json"),
    v9Census: readJson("data/venue-eligibility/venue-complete-census.v9.json"),
    generatedAt: new Date().toISOString(),
  });
  writeJson("artifacts/order3442/venue-eligibility-manifest.v10.json", result.manifest);
  writeJson("data/venue-eligibility/venue-complete-census.v10.json", result.census);
  writeJson("data/venue-eligibility/venue-final-spot-check.v10.json", result.spotCheck);
  writeJson("data/venue-eligibility/venue-eligibility-summary.v10.json", result.summary);
  process.stdout.write(`${JSON.stringify({
    policyVersion: result.summary.policyVersion,
    total: result.summary.total,
    counts: result.summary.counts,
    changedFromV9: result.summary.changedFromV9,
    checksum: result.summary.checksum,
  }, null, 2)}\n`);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) run();
