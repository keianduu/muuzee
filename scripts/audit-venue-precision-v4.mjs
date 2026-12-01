import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FOREIGN_KEY_QUERY,
  buildVenueRelationCountQuery,
  indexVenueRelationCounts,
} from "./audit-venue-precision-v3.mjs";
import {
  APPROVED_PROD_REMOTE_ARGUMENT,
  createSupabaseCliExecutor,
} from "./lib/venue-discovery-inventory-persistence.mjs";
import { APPROVED_PROD_PROJECT_REF } from "./lib/venue-discovery-inventory-generator.mjs";
import { venueEligibilityV3Checksum } from "./lib/venue-eligibility-manifest-v3.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const V3_ARTIFACT = join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v3.json");
const SEMANTIC_REVIEW = join(ROOT, "data/venue-eligibility/venue-semantic-review.v4.json");
const PRIVATE_ARTIFACT = join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v4.json");
const PUBLIC_SUMMARY = join(ROOT, "data/venue-eligibility/venue-eligibility-summary.v4.json");

export const VENUE_ELIGIBILITY_V4_POLICY_VERSION = "2026-12-01.4-proposal";

const VENUE_METADATA_QUERY = `select
  v.id::text as venue_id,
  v.region,
  v.prefecture,
  v.city,
  exists (
    select 1
    from public.source_records sr
    join public.data_sources ds on ds.id = sr.data_source_id and ds.key = 'wikidata'
    where sr.venue_id = v.id
      and jsonb_typeof(sr.raw_payload #> '{raw,claims,P576}') = 'array'
      and jsonb_array_length(sr.raw_payload #> '{raw,claims,P576}') > 0
  ) as has_dissolution_claim
from public.venues v
order by v.id;`;

function relationKey(row) {
  return `${row.table_name}.${row.column_name}`;
}

function total(values) {
  return Object.values(values || {}).reduce((sum, value) => sum + Number(value || 0), 0);
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

function indexSemanticReview(review) {
  const byQid = new Map();
  for (const record of review.records || []) {
    if (!/^Q\d+$/.test(record.qid) || byQid.has(record.qid)) {
      throw new Error(`Invalid or duplicate semantic review QID: ${String(record.qid)}`);
    }
    byQid.set(record.qid, record);
  }
  return byQid;
}

function semanticReason(record) {
  if (record.outcome === "verified_correct") return "semantic_official_keep";
  if (record.outcome === "identity_mismatch") return "semantic_identity_mismatch";
  if (record.outcome === "verified_false") return "semantic_false_keep";
  return "semantic_scope_uncertain";
}

function applySemanticDecision(record, semantic) {
  return {
    ...record,
    decision: semantic.decision,
    transition: record.previousDecision ? `${record.previousDecision}->${semantic.decision}` : `new->${semantic.decision}`,
    transitionReason: semanticReason(semantic),
    facilityCategory: semantic.category,
    identityEvidence: "official_facility",
    relevanceEvidence: semantic.outcome === "verified_correct" ? "official_facility" : "official_registry",
    activityEvidence: semantic.outcome === "verified_correct" ? "official_facility" : "missing",
    confidence: semantic.outcome === "uncertain" ? "low" : "high",
    reasonCode: semanticReason(semantic),
    evidenceUrls: semantic.evidenceUrls,
  };
}

function applyV4Policy(record, metadata, semanticByQid) {
  const semantic = record.qids.map((qid) => semanticByQid.get(qid)).find(Boolean);
  if (semantic) return applySemanticDecision(record, semantic);
  if (metadata.has_dissolution_claim === true && record.decision === "keep") {
    return {
      ...record,
      decision: "review",
      transition: record.previousDecision ? `${record.previousDecision}->review` : "new->review",
      transitionReason: "semantic_historical_signal",
      facilityCategory: "historical_closed",
      activityEvidence: "missing",
      confidence: "medium",
      reasonCode: "semantic_historical_signal",
    };
  }
  if (record.decision === "keep" && ["gallery", "craft_design"].includes(record.facilityCategory)) {
    return {
      ...record,
      decision: "review",
      transition: record.previousDecision ? `${record.previousDecision}->review` : "new->review",
      transitionReason: "semantic_evidence_required",
      activityEvidence: "missing",
      confidence: "medium",
      reasonCode: "semantic_evidence_required",
    };
  }
  return record;
}

function transitionMatrix(records, previousField) {
  const values = ["keep", "review", "exclude"];
  const matrix = Object.fromEntries(values.map((from) => [from, Object.fromEntries(values.map((to) => [to, 0]))]));
  for (const record of records) {
    const from = record[previousField];
    if (matrix[from] && Object.hasOwn(matrix[from], record.decision)) matrix[from][record.decision] += 1;
  }
  return matrix;
}

export function buildVenueEligibilityV4Manifest(v3Artifact, semanticReview, metadataRows, foreignKeys, relationCountsByVenue, generatedAt) {
  if (semanticReview.policyVersion !== VENUE_ELIGIBILITY_V4_POLICY_VERSION) throw new Error("Semantic review policy version mismatch.");
  const semanticByQid = indexSemanticReview(semanticReview);
  const metadataByVenue = new Map(metadataRows.map((row) => [row.venue_id, row]));
  const v3DecisionByVenue = new Map(v3Artifact.records.map((record) => [record.venueId, record.decision]));
  const records = v3Artifact.records.map((record) => {
    const metadata = metadataByVenue.get(record.venueId);
    const relations = relationCountsByVenue.get(record.venueId);
    if (!metadata || !relations) throw new Error(`Missing current metadata for Venue ${record.venueId}`);
    const serviceProtectionTotal = total(relations.serviceProtection);
    const auditHistoryTotal = total(relations.auditHistory);
    const updated = applyV4Policy(record, metadata, semanticByQid);
    return {
      ...updated,
      relationCounts: relations,
      relationImpact: {
        hasServiceProtection: serviceProtectionTotal > 0,
        hasAuditHistory: auditHistoryTotal > 0,
        serviceProtectionTotal,
        auditHistoryTotal,
      },
    };
  }).sort((left, right) => left.venueId.localeCompare(right.venueId));

  if (!records.length || records.length !== v3Artifact.records.length || new Set(records.map((record) => record.venueId)).size !== records.length) {
    throw new Error("Venue v4 manifest identity partition mismatch.");
  }
  const counts = { keep: 0, review: 0, exclude: 0 };
  const reasonCounts = {};
  const categories = {};
  const relationImpact = { keep: 0, review: 0, exclude: 0 };
  for (const record of records) {
    counts[record.decision] += 1;
    reasonCounts[record.reasonCode] = (reasonCounts[record.reasonCode] || 0) + 1;
    categories[record.facilityCategory] = (categories[record.facilityCategory] || 0) + 1;
    if (record.relationImpact.hasServiceProtection) relationImpact[record.decision] += 1;
  }
  const checksum = venueEligibilityV3Checksum(VENUE_ELIGIBILITY_V4_POLICY_VERSION, records);
  const excludedWithServiceProtection = records.filter((record) => record.decision === "exclude" && record.relationImpact.hasServiceProtection).length;
  const samplingMetadata = metadataRows.map((row) => ({
    venueId: row.venue_id,
    region: row.region,
    prefecture: row.prefecture,
    city: row.city,
    hasDissolutionClaim: row.has_dissolution_claim === true,
  }));
  return {
    manifest: {
      policyVersion: VENUE_ELIGIBILITY_V4_POLICY_VERSION,
      generatedAt,
      records,
      checksum,
      samplingMetadata,
    },
    summary: {
      policyVersion: VENUE_ELIGIBILITY_V4_POLICY_VERSION,
      generatedAt,
      total: records.length,
      counts,
      reasonCounts,
      categories,
      transitionFromV2: transitionMatrix(records, "previousDecision"),
      transitionFromV3: (() => {
        const values = ["keep", "review", "exclude"];
        const matrix = Object.fromEntries(values.map((from) => [from, Object.fromEntries(values.map((to) => [to, 0]))]));
        for (const record of records) matrix[v3DecisionByVenue.get(record.venueId)][record.decision] += 1;
        return matrix;
      })(),
      changedFromV3: records.filter((record) => v3DecisionByVenue.get(record.venueId) !== record.decision).length,
      relationImpact,
      foreignKeyCount: foreignKeys.length,
      foreignKeys: foreignKeys.map(relationKey),
      integrity: {
        duplicateVenueIds: 0,
        missingDecisions: records.filter((record) => !record.decision).length,
        partitionMatchesTotal: Object.values(counts).reduce((sum, count) => sum + count, 0) === records.length,
        excludedWithServiceProtection,
      },
      checksum,
    },
  };
}

async function run() {
  if (process.argv.slice(2).join(" ") !== "--prod-read-only") throw new Error("Exact --prod-read-only intent is required.");
  const execute = createSupabaseCliExecutor({
    approvedProjectRef: APPROVED_PROD_PROJECT_REF,
    timeoutMs: 180_000,
    maxBufferBytes: 32 * 1024 * 1024,
  });
  const read = (sql) => execute(["db", "query", sql, "--read-only", APPROVED_PROD_REMOTE_ARGUMENT, "--output-format=json"]);
  const target = read(`select '${APPROVED_PROD_PROJECT_REF}'::text as approved_project_ref;`).rows[0];
  if (target?.approved_project_ref !== APPROVED_PROD_PROJECT_REF) throw new Error("Production target verification failed.");

  const v3Artifact = JSON.parse(readFileSync(V3_ARTIFACT, "utf8"));
  const semanticReview = JSON.parse(readFileSync(SEMANTIC_REVIEW, "utf8"));
  const metadataRows = read(VENUE_METADATA_QUERY).rows;
  const foreignKeys = read(FOREIGN_KEY_QUERY).rows;
  const countRows = read(buildVenueRelationCountQuery(foreignKeys)).rows;
  const relationCounts = indexVenueRelationCounts(v3Artifact.records.map((record) => record.venueId), foreignKeys, countRows);
  const generatedAt = new Date().toISOString();
  const { manifest, summary } = buildVenueEligibilityV4Manifest(v3Artifact, semanticReview, metadataRows, foreignKeys, relationCounts, generatedAt);
  if (summary.total !== 4_946) throw new Error(`Production Venue total mismatch: ${summary.total}`);
  writeJson(PRIVATE_ARTIFACT, { target: APPROVED_PROD_PROJECT_REF, readOnly: true, foreignKeys, ...manifest });
  writeJson(PUBLIC_SUMMARY, {
    ...summary,
    target: "Production read-only",
    activeProductionPolicyUnchanged: "2026-12-01.2",
    activeProductionChecksumUnchanged: "8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416",
    sourceManifestPreserved: "2026-12-01.3-proposal",
    privateArtifact: "artifacts/order3442/venue-eligibility-manifest.v4.json (Git-ignored)",
  });
  process.stdout.write(`${JSON.stringify({
    target: APPROVED_PROD_PROJECT_REF,
    readOnly: true,
    policyVersion: manifest.policyVersion,
    total: summary.total,
    counts: summary.counts,
    transitionFromV3: summary.transitionFromV3,
    checksum: summary.checksum,
    foreignKeyCount: summary.foreignKeyCount,
    excludedWithServiceProtection: summary.integrity.excludedWithServiceProtection,
  }, null, 2)}\n`);
}

if (process.env.VITEST !== "true" && fileURLToPath(import.meta.url) === process.argv[1]) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : "Venue precision v4 audit failed.");
    process.exitCode = 1;
  });
}
