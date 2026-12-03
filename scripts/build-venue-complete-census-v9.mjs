import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { venueEligibilityV3Checksum } from "./lib/venue-eligibility-manifest-v3.mjs";
import { evaluateCoverageBenchmark } from "./evaluate-venue-precision-v7.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const VENUE_ELIGIBILITY_V9_POLICY_VERSION = "2026-12-03.9-proposal";
const V8_POLICY_VERSION = "2026-12-03.8-proposal";
const V8_CHECKSUM = "0e9533a2b1fe00a0802cfa0e29e51f23377dd35078ea9749e2c44c144ba4cca6";
const OUTCOMES = new Set(["verified_correct", "verified_false", "identity_mismatch", "uncertain"]);
const IDENTITY_RESULTS = new Set(["confirmed", "mismatch", "uncertain"]);
const RELEVANCE_RESULTS = new Set(["eligible", "ineligible", "uncertain"]);
const ACTIVITY_RESULTS = new Set(["active", "temporary_closed", "closed", "ended", "unknown"]);
const UUID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i;

function readJson(path) {
  return JSON.parse(readFileSync(join(ROOT, path), "utf8"));
}

function writeJson(path, value) {
  const target = join(ROOT, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

function sortedQids(values) {
  return [...new Set(values)].sort();
}

export function venueCensusId(qids, name) {
  return createHash("sha256").update(`${sortedQids(qids).join(",")}|${name}`).digest("hex").slice(0, 16);
}

function censusKey(record) {
  return venueCensusId(record.qids, record.name);
}

function requireUrl(value, label) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} has an invalid evidence URL`);
  }
  if (!new Set(["https:", "http:"]).has(url.protocol)) throw new Error(`${label} evidence URL must use HTTP(S)`);
}

function validateEvidenceRecord(record, label) {
  if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error(`${label} must be an object`);
  if (!Array.isArray(record.qids) || !record.qids.length || record.qids.some((qid) => !/^Q\d+$/.test(qid))) throw new Error(`${label} has invalid QIDs`);
  if (typeof record.name !== "string" || !record.name.trim()) throw new Error(`${label} has no name`);
  if (record.censusId && record.censusId !== censusKey(record)) throw new Error(`${label} census ID mismatch`);
  if (!IDENTITY_RESULTS.has(record.identityResult)) throw new Error(`${label} has invalid identity result`);
  if (!RELEVANCE_RESULTS.has(record.relevanceResult)) throw new Error(`${label} has invalid relevance result`);
  const activityResult = record.activityResult === "permanent_closed"
    ? "closed"
    : record.activityResult === "uncertain"
      ? "unknown"
      : record.activityResult;
  if (!ACTIVITY_RESULTS.has(activityResult)) throw new Error(`${label} has invalid activity result`);
  if (!OUTCOMES.has(record.outcome)) throw new Error(`${label} has invalid outcome`);
  if (!Array.isArray(record.evidenceUrls) || !record.evidenceUrls.length) throw new Error(`${label} has no facility evidence`);
  for (const url of record.evidenceUrls) requireUrl(url, label);
  if (typeof record.rationale !== "string" || record.rationale.trim().length < 20) throw new Error(`${label} rationale is not facility-specific`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(record.evidenceCheckedDate)) throw new Error(`${label} has no evidence check date`);
  if (record.outcome === "verified_correct" && (
    record.identityResult !== "confirmed"
    || record.relevanceResult !== "eligible"
    || !new Set(["active", "temporary_closed"]).has(activityResult)
  )) throw new Error(`${label} incorrectly marks incomplete evidence as verified correct`);
  if (record.outcome === "identity_mismatch" && record.identityResult !== "mismatch") throw new Error(`${label} identity mismatch outcome is inconsistent`);
  if (record.identityResult === "mismatch" && record.outcome !== "identity_mismatch") throw new Error(`${label} mismatched identity must use identity_mismatch outcome`);
  if (UUID_PATTERN.test(JSON.stringify(record))) throw new Error(`${label} contains a Production UUID`);
  return {
    censusId: censusKey(record),
    qids: sortedQids(record.qids),
    name: record.name,
    identityResult: record.identityResult,
    relevanceResult: record.relevanceResult,
    activityResult,
    evidenceUrls: [...new Set(record.evidenceUrls)],
    rationale: record.rationale.trim(),
    outcome: record.outcome,
    evidenceCheckedDate: record.evidenceCheckedDate,
  };
}

function transitionReason(record) {
  if (record.outcome === "identity_mismatch") return "complete_census_identity_mismatch";
  if (record.activityResult === "closed") return "complete_census_permanent_closure";
  if (record.activityResult === "ended") return "complete_census_activity_ended";
  if (record.identityResult !== "confirmed") return "complete_census_identity_unresolved";
  if (record.relevanceResult === "ineligible") return "complete_census_not_eligible_facility";
  return "complete_census_evidence_unresolved";
}

function activityEvidence(record) {
  if (record.activityResult === "active") return "official_current_facility_evidence";
  if (record.activityResult === "temporary_closed") return "official_bounded_continuity_evidence";
  if (record.activityResult === "closed") return "official_closure_evidence";
  if (record.activityResult === "ended") return "official_activity_termination_evidence";
  return "current_operation_unconfirmed";
}

function transitionMatrix(records, priorByVenue) {
  const values = ["keep", "review", "exclude"];
  const matrix = Object.fromEntries(values.map((from) => [from, Object.fromEntries(values.map((to) => [to, 0]))]));
  for (const record of records) matrix[priorByVenue.get(record.venueId)][record.decision] += 1;
  return matrix;
}

export function buildVenueEligibilityV9({ v8Manifest, v8Summary, independentEvidence, developmentCensus, batchEvidence, benchmark, expectedPresentBenchmark = null, generatedAt }) {
  if (v8Manifest.policyVersion !== V8_POLICY_VERSION || v8Manifest.checksum !== V8_CHECKSUM) throw new Error("Frozen v8 manifest identity mismatch");
  if (v8Summary.policyVersion !== V8_POLICY_VERSION || v8Summary.checksum !== V8_CHECKSUM) throw new Error("Frozen v8 summary identity mismatch");
  const keepRecords = v8Manifest.records.filter((record) => record.decision === "keep");
  if (keepRecords.length !== 611) throw new Error("Frozen v8 Keep population mismatch");

  const developmentQids = new Set(developmentCensus.records.map((record) => record.qid));
  const evidenceRecords = [
    ...independentEvidence.records.map((record) => ({ ...record, evidenceOrigin: "v8_independent_reuse" })),
    ...batchEvidence.flatMap((batch) => batch.records.map((record) => ({
      ...record,
      evidenceOrigin: record.qids.some((qid) => developmentQids.has(qid))
        ? "v8_development_revalidated"
        : "phase_c5_new_research",
    }))),
  ].map((record, index) => ({ ...validateEvidenceRecord(record, `Census evidence ${index + 1}`), evidenceOrigin: record.evidenceOrigin }));

  if (evidenceRecords.length !== 611) throw new Error("Complete census must contain exactly 611 records");
  const evidenceById = new Map();
  for (const record of evidenceRecords) {
    if (evidenceById.has(record.censusId)) throw new Error(`Duplicate census evidence ${record.censusId}`);
    evidenceById.set(record.censusId, record);
  }
  const expectedIds = new Set(keepRecords.map(censusKey));
  if (expectedIds.size !== 611 || evidenceById.size !== expectedIds.size) throw new Error("Complete census identity set mismatch");
  for (const id of expectedIds) if (!evidenceById.has(id)) throw new Error(`Missing census evidence ${id}`);
  for (const id of evidenceById.keys()) if (!expectedIds.has(id)) throw new Error(`Out-of-population census evidence ${id}`);

  const priorByVenue = new Map(v8Manifest.records.map((record) => [record.venueId, record.decision]));
  const records = v8Manifest.records.map((record) => {
    if (record.decision !== "keep") return record;
    const evidence = evidenceById.get(censusKey(record));
    if (evidence.outcome === "verified_correct") {
      return {
        ...record,
        transition: "keep->keep",
        transitionReason: "complete_census_verified_eligible",
        identityEvidence: "facility_level_official_evidence",
        relevanceEvidence: "facility_level_official_evidence",
        activityEvidence: activityEvidence(evidence),
        confidence: "high",
        reasonCode: "complete_census_verified_eligible",
        evidenceUrls: evidence.evidenceUrls,
      };
    }
    return {
      ...record,
      decision: "review",
      transition: "keep->review",
      transitionReason: transitionReason(evidence),
      identityEvidence: evidence.identityResult === "confirmed" ? "facility_level_official_evidence" : "identity_unresolved",
      relevanceEvidence: evidence.relevanceResult === "eligible" ? "facility_level_official_evidence" : "eligibility_unresolved_or_ineligible",
      activityEvidence: activityEvidence(evidence),
      confidence: evidence.outcome === "verified_false" ? "high" : "low",
      reasonCode: transitionReason(evidence),
      evidenceUrls: evidence.evidenceUrls,
    };
  }).sort((left, right) => left.venueId.localeCompare(right.venueId));

  const counts = Object.fromEntries(["keep", "review", "exclude"].map((decision) => [decision, records.filter((record) => record.decision === decision).length]));
  const outcomeCounts = Object.fromEntries([...OUTCOMES].map((outcome) => [outcome, evidenceRecords.filter((record) => record.outcome === outcome).length]));
  const checksum = venueEligibilityV3Checksum(VENUE_ELIGIBILITY_V9_POLICY_VERSION, records);
  const coverageBenchmark = evaluateCoverageBenchmark({ records }, benchmark);
  if (expectedPresentBenchmark !== null && coverageBenchmark.present !== expectedPresentBenchmark) throw new Error("Coverage benchmark identity set changed");
  const confirmedFalseV8Records = ["Q11337011", "Q24868410", "Q11273192", "Q1053582"];
  for (const qid of confirmedFalseV8Records) {
    const record = records.find((candidate) => candidate.qids.includes(qid));
    if (!record || record.decision === "keep") throw new Error(`Known v8 defect remains Keep: ${qid}`);
  }
  if (records.length !== 4_946 || new Set(records.map((record) => record.venueId)).size !== records.length) throw new Error("Venue v9 identity partition mismatch");
  if (records.some((record) => record.decision === "exclude" && record.relationImpact.hasServiceProtection)) throw new Error("Venue v9 excludes a protected relation");

  const manifest = {
    target: v8Manifest.target,
    readOnly: true,
    policyVersion: VENUE_ELIGIBILITY_V9_POLICY_VERSION,
    generatedAt,
    foreignKeys: v8Manifest.foreignKeys,
    records,
    checksum,
  };
  const census = {
    policyVersion: VENUE_ELIGIBILITY_V9_POLICY_VERSION,
    sourcePolicyVersion: V8_POLICY_VERSION,
    sourceManifestChecksum: V8_CHECKSUM,
    generatedAt,
    productionUuidIncluded: false,
    population: 611,
    evidenceCoverage: { completed: 611, missing: 0, rate: 1 },
    evidenceOrigins: {
      v8IndependentReuse: evidenceRecords.filter((record) => record.evidenceOrigin === "v8_independent_reuse").length,
      v8DevelopmentRevalidated: evidenceRecords.filter((record) => record.evidenceOrigin === "v8_development_revalidated").length,
      phaseC5NewResearch: evidenceRecords.filter((record) => record.evidenceOrigin === "phase_c5_new_research").length,
    },
    outcomeCounts,
    records: evidenceRecords.sort((left, right) => left.censusId.localeCompare(right.censusId)),
  };
  if (UUID_PATTERN.test(JSON.stringify(census))) throw new Error("Public census contains a Production UUID");

  const summary = {
    policyVersion: VENUE_ELIGIBILITY_V9_POLICY_VERSION,
    generatedAt,
    total: records.length,
    counts,
    transitionFromV8: transitionMatrix(records, priorByVenue),
    changedFromV8: records.filter((record) => priorByVenue.get(record.venueId) !== record.decision).length,
    censusOutcomeCounts: outcomeCounts,
    evidenceCoverage: census.evidenceCoverage,
    coverageBenchmark: {
      total: coverageBenchmark.total,
      present: coverageBenchmark.present,
      keep: coverageBenchmark.keep,
      review: coverageBenchmark.review,
      exclude: coverageBenchmark.exclude,
      missingAcquisitionGap: coverageBenchmark.missingAcquisitionGap,
      falseExclusionObserved: coverageBenchmark.falseExclusionObserved,
    },
    relationImpact: Object.fromEntries(["keep", "review", "exclude"].map((decision) => [decision, records.filter((record) => record.decision === decision && record.relationImpact.hasServiceProtection).length])),
    foreignKeyCount: v8Manifest.foreignKeys.length,
    protectedRelationForeignKeyCount: v8Manifest.foreignKeys.filter((row) => row.table_name !== "venue_eligibility_decisions").length,
    integrity: {
      duplicateVenueIds: 0,
      missingDecisions: records.filter((record) => !record.decision).length,
      partitionMatchesTotal: Object.values(counts).reduce((sum, value) => sum + value, 0) === records.length,
      excludedWithServiceProtection: records.filter((record) => record.decision === "exclude" && record.relationImpact.hasServiceProtection).length,
    },
    checksum,
    activeProductionPolicyUnchanged: "2026-12-01.2",
    activeProductionChecksumUnchanged: "8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416",
    privateArtifact: "artifacts/order3442/venue-eligibility-manifest.v9.json (Git-ignored)",
  };
  const audit = {
    policyVersion: VENUE_ELIGIBILITY_V9_POLICY_VERSION,
    manifestChecksum: checksum,
    sourcePolicyVersion: V8_POLICY_VERSION,
    population: 611,
    completed: 611,
    outcomes: outcomeCounts,
    retainedKeep: counts.keep,
    isolatedToReview: counts.review - v8Summary.counts.review,
    finalKeepEvidenceCoverage: { numerator: counts.keep, denominator: counts.keep, rate: 1 },
    evaluationMethod: "complete_facility_level_census",
    historicalPhaseC4IndependentEstimate: { point: 0.94, confidenceInterval95: [0.8899, 0.9681] },
    coverageBenchmark,
    residualRisk: "The census establishes dated facility-level evidence for every retained Keep record; it does not guarantee future operation, source correctness, or permanent absence of identity drift.",
    rolloutJudgment: "human_review_required",
    productionMutation: 0,
  };
  return { manifest, census, summary, audit };
}

function run() {
  const input = {
    v8Manifest: readJson("artifacts/order3442/venue-eligibility-manifest.v8.json"),
    v8Summary: readJson("data/venue-eligibility/venue-eligibility-summary.v8.json"),
    independentEvidence: readJson("data/venue-eligibility/venue-independent-verification.v8.json"),
    developmentCensus: readJson("data/venue-eligibility/venue-development-census.v8.json"),
    batchEvidence: Array.from({ length: 12 }, (_, index) => readJson(`data/venue-eligibility/venue-complete-census-v8.batch-${String(index + 1).padStart(2, "0")}.json`)),
    benchmark: readJson("data/venue-eligibility/venue-quality-benchmark.v3.json"),
    expectedPresentBenchmark: 56,
    generatedAt: new Date().toISOString(),
  };
  const result = buildVenueEligibilityV9(input);
  writeJson("artifacts/order3442/venue-eligibility-manifest.v9.json", result.manifest);
  writeJson("data/venue-eligibility/venue-complete-census.v9.json", result.census);
  writeJson("data/venue-eligibility/venue-eligibility-summary.v9.json", result.summary);
  writeJson("data/venue-eligibility/venue-precision-audit.v9.json", result.audit);
  process.stdout.write(`${JSON.stringify({
    policyVersion: result.summary.policyVersion,
    total: result.summary.total,
    counts: result.summary.counts,
    outcomes: result.census.outcomeCounts,
    evidenceOrigins: result.census.evidenceOrigins,
    changedFromV8: result.summary.changedFromV8,
    checksum: result.summary.checksum,
  }, null, 2)}\n`);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) run();
