import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assessVenueEligibility, VENUE_ELIGIBILITY_POLICY_VERSION } from "../src/lib/wikidata/venue-eligibility.ts";
import { normalizeVenueIdentity } from "../src/lib/venue-canonicalization/matcher.ts";
import {
  APPROVED_PROD_REMOTE_ARGUMENT,
  createSupabaseCliExecutor,
} from "./lib/venue-discovery-inventory-persistence.mjs";
import { APPROVED_PROD_PROJECT_REF } from "./lib/venue-discovery-inventory-generator.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PREVIOUS_PRIVATE_ARTIFACT = join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v1.json");
const PRIVATE_ARTIFACT = join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v2.json");
const PUBLIC_SUMMARY = join(ROOT, "data/venue-eligibility/venue-eligibility-summary.v2.json");
const COVERAGE_GAPS = join(ROOT, "data/venue-eligibility/venue-coverage-gaps.v2.json");
const BENCHMARK = join(ROOT, "data/venue-eligibility/venue-quality-benchmark.v2.json");

const SERVICE_RELATION_TABLES = new Set([
  "collection_holdings",
  "exhibition_occurrences",
  "media_assets",
  "user_artwall_items",
  "user_favorite_items",
  "user_saved_items",
  "user_seen_items",
  "work_import_candidates",
  "work_presentations",
]);

const VENUE_QUERY = `with wikidata as (
  select
    sr.venue_id,
    array_agg(distinct sr.external_id order by sr.external_id)
      filter (where sr.external_id ~ '^Q[0-9]+$') as qids,
    array_agg(distinct direct_type.value order by direct_type.value)
      filter (where direct_type.value ~ '^Q[0-9]+$') as direct_type_ids,
    array_agg(distinct discovery_root.value order by discovery_root.value)
      filter (where discovery_root.value ~ '^Q[0-9]+$') as discovery_root_ids
  from public.source_records sr
  join public.data_sources ds on ds.id = sr.data_source_id and ds.key = 'wikidata'
  left join lateral jsonb_array_elements_text(
    case when jsonb_typeof(sr.raw_payload #> '{normalized,rawTypeIds}') = 'array'
      then sr.raw_payload #> '{normalized,rawTypeIds}' else '[]'::jsonb end
  ) direct_type(value) on true
  left join lateral jsonb_array_elements_text(
    case when jsonb_typeof(sr.raw_payload #> '{normalized,discoveryRootIds}') = 'array'
      then sr.raw_payload #> '{normalized,discoveryRootIds}' else '[]'::jsonb end
  ) discovery_root(value) on true
  where sr.venue_id is not null
  group by sr.venue_id
)
select
  v.id::text as venue_id,
  v.name,
  v.name_en,
  v.venue_type,
  v.publication_status,
  v.official_url,
  coalesce(w.qids, '{}'::text[]) as qids,
  coalesce(w.direct_type_ids, '{}'::text[]) as direct_type_ids,
  coalesce(w.discovery_root_ids, '{}'::text[]) as discovery_root_ids
from public.venues v
left join wikidata w on w.venue_id = v.id
order by v.id;`;

const FOREIGN_KEY_QUERY = `select
  ns.nspname as schema_name,
  child.relname as table_name,
  child_col.attname as column_name,
  confdeltype as delete_action
from pg_constraint constraint_row
join pg_class child on child.oid = constraint_row.conrelid
join pg_namespace ns on ns.oid = child.relnamespace
join pg_class parent on parent.oid = constraint_row.confrelid
join unnest(constraint_row.conkey) with ordinality child_key(attnum, ord) on true
join unnest(constraint_row.confkey) with ordinality parent_key(attnum, ord) on parent_key.ord = child_key.ord
join pg_attribute child_col on child_col.attrelid = child.oid and child_col.attnum = child_key.attnum
join pg_attribute parent_col on parent_col.attrelid = parent.oid and parent_col.attnum = parent_key.attnum
where constraint_row.contype = 'f'
  and ns.nspname = 'public'
  and parent.relname = 'venues'
  and parent_col.attname = 'id'
order by table_name, column_name;`;

const WORK_REVIEW_QUERY = `select
  candidate.id::text as candidate_id,
  candidate.external_id,
  candidate.title,
  candidate.source_venue_name,
  candidate.match_status,
  candidate.matched_venue_id::text as matched_venue_id,
  venue.name as matched_venue_name
from public.work_import_candidates candidate
left join public.venues venue on venue.id = candidate.matched_venue_id
where candidate.match_status in ('candidate', 'ambiguous')
order by candidate.id;`;

const BASELINE_QUERY = `select jsonb_build_object(
  'venues', (select count(*) from public.venues),
  'published', (select count(*) from public.venues where publication_status = 'published'),
  'inventoryTotal', (select count(*) from public.venue_discovery_inventory),
  'inventoryPending', (select count(*) from public.venue_discovery_inventory where state = 'pending'),
  'inventoryProcessing', (select count(*) from public.venue_discovery_inventory where state = 'processing'),
  'holdings', (select count(*) from public.collection_holdings),
  'imageCandidates', (select count(*) from public.source_image_candidates source_candidate join public.source_records source on source.id = source_candidate.source_record_id where source.venue_id is not null),
  'mediaAssets', (select count(*) from public.media_assets where venue_id is not null)
) as baseline;`;

function arrayValue(value) {
  if (Array.isArray(value)) return value.map(String);
  if (value === null || value === undefined || value === "{}") return [];
  if (typeof value === "string" && value.startsWith("{") && value.endsWith("}")) {
    return value.slice(1, -1).split(",").filter(Boolean).map((item) => item.replace(/^"|"$/g, ""));
  }
  throw new Error("Unexpected PostgreSQL array representation.");
}

function stableChecksum(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function safeIdentifier(value) {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) throw new Error(`Unsafe schema identifier: ${value}`);
  return value;
}

function relationKey(foreignKey) {
  return `${foreignKey.table_name}.${foreignKey.column_name}`;
}

export function classifyVenueForeignKey(foreignKey) {
  return SERVICE_RELATION_TABLES.has(foreignKey.table_name) ? "serviceProtection" : "auditHistory";
}

export function buildVenueRelationCountQuery(foreignKeys) {
  if (!foreignKeys.length) throw new Error("Venue foreign-key metadata is empty.");
  return foreignKeys.map((foreignKey) => {
    const schema = safeIdentifier(foreignKey.schema_name);
    const table = safeIdentifier(foreignKey.table_name);
    const column = safeIdentifier(foreignKey.column_name);
    return `select '${relationKey(foreignKey)}'::text as relation_key, ${column}::text as venue_id, count(*)::integer as relation_count
from ${schema}.${table}
where ${column} is not null
group by ${column}`;
  }).join("\nunion all\n");
}

export function indexVenueRelationCounts(venueIds, foreignKeys, countRows) {
  const relationKeys = foreignKeys.map(relationKey);
  if (new Set(relationKeys).size !== relationKeys.length) throw new Error("Duplicate Venue foreign-key metadata.");
  const byVenue = new Map(venueIds.map((venueId) => [venueId, {
    all: Object.fromEntries(relationKeys.map((key) => [key, 0])),
    serviceProtection: {},
    auditHistory: {},
  }]));
  const metadataByKey = new Map(foreignKeys.map((foreignKey) => [relationKey(foreignKey), foreignKey]));
  for (const row of countRows) {
    const metadata = metadataByKey.get(row.relation_key);
    if (!metadata) throw new Error(`Unknown Venue relation key: ${row.relation_key}`);
    const venue = byVenue.get(row.venue_id);
    if (!venue) throw new Error(`Venue relation count references an unknown Canonical: ${row.venue_id}`);
    const count = Number(row.relation_count);
    if (!Number.isFinite(count) || count < 0) throw new Error(`Invalid Venue relation count for ${row.relation_key}`);
    venue.all[row.relation_key] = count;
  }
  for (const venue of byVenue.values()) {
    for (const foreignKey of foreignKeys) {
      const key = relationKey(foreignKey);
      venue[classifyVenueForeignKey(foreignKey)][key] = venue.all[key];
    }
  }
  return byVenue;
}

function legacyRelationCounts(row) {
  return {
    "collection_holdings.venue_id": Number(row.collection_holdings || 0),
    "work_presentations.venue_id": Number(row.work_presentations || 0),
    "work_import_candidates.matched_venue_id": Number(row.work_candidates || 0),
    "exhibition_occurrences.venue_id": Number(row.exhibition_occurrences || 0),
    "media_assets.venue_id": Number(row.media_assets || 0),
    "user_actions.venue_id": Number(row.personal_actions || 0),
  };
}

function hostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

function buildBenchmarkResult(records, benchmark) {
  const byQid = new Map(records.flatMap((record) => record.qids.map((qid) => [qid, record])));
  const normalizedNames = new Map();
  const officialDomains = new Map();
  for (const record of records) {
    for (const name of [record.name, record.nameEn].filter(Boolean)) {
      const key = normalizeVenueIdentity(String(name));
      if (key) normalizedNames.set(key, [...(normalizedNames.get(key) || []), record]);
    }
    const domain = hostname(record.officialUrl);
    if (domain) officialDomains.set(domain, [...(officialDomains.get(domain) || []), record]);
  }
  const evaluate = (item) => {
    const qidMatch = item.qid ? byQid.get(item.qid) : null;
    const nameMatches = normalizedNames.get(normalizeVenueIdentity(item.name)) || [];
    const domainMatches = officialDomains.get(hostname(item.evidenceUrl)) || [];
    const record = qidMatch || (nameMatches.length === 1 ? nameMatches[0] : null) || (domainMatches.length === 1 ? domainMatches[0] : null);
    return {
      ...item,
      present: Boolean(record),
      matchBasis: qidMatch ? "qid" : nameMatches.length === 1 ? "normalized_name" : domainMatches.length === 1 ? "official_domain" : "none",
      decision: record?.decision || "missing",
      reasonCode: record?.reasonCode || null,
    };
  };
  return {
    expectedKeep: benchmark.expectedKeep.map(evaluate),
    expectedExclude: benchmark.expectedExclude.map(evaluate),
    expectedCoverage: benchmark.expectedCoverage.map(evaluate),
  };
}

function emptyTransitionMatrix() {
  return Object.fromEntries(["keep", "exclude", "review"].map((from) => [
    from,
    { keep: 0, exclude: 0, review: 0 },
  ]));
}

export function buildVenueEligibilityManifest(rows, benchmark, generatedAt, options = {}) {
  const previousByVenue = new Map((options.previousRecords || []).map((record) => [record.venueId, record]));
  const records = rows.map((row) => {
    const qids = arrayValue(row.qids);
    const directTypeIds = arrayValue(row.direct_type_ids);
    const discoveryRootIds = arrayValue(row.discovery_root_ids);
    const relationGroups = options.relationCountsByVenue?.get(row.venue_id) || {
      all: legacyRelationCounts(row),
      serviceProtection: legacyRelationCounts(row),
      auditHistory: {},
    };
    const assessment = assessVenueEligibility({
      qids,
      directTypeIds,
      discoveryRootIds,
      relationCounts: relationGroups.serviceProtection,
      relationCountsComplete: true,
    });
    const previous = previousByVenue.get(row.venue_id);
    return {
      venueId: row.venue_id,
      qids,
      name: row.name,
      nameEn: row.name_en,
      venueType: row.venue_type,
      publicationStatus: row.publication_status,
      officialUrl: row.official_url,
      directTypeIds,
      discoveryRootIds,
      decision: assessment.decision,
      previousDecision: previous?.decision || null,
      transition: previous ? `${previous.decision}->${assessment.decision}` : "new",
      confidence: assessment.confidence,
      reasonCode: assessment.reasonCode,
      matchedClassIds: assessment.matchedClassIds,
      evidenceUrls: assessment.evidenceUrls,
      evidenceSources: assessment.evidenceUrls.length > 0
        ? ["official_website"]
        : qids.length > 0
          ? ["wikidata_saved_payload"]
          : [],
      identityConflicts: {
        multipleQids: qids.length > 1,
        conflictingEvidence: assessment.reasonCode === "conflicting_identity_evidence",
      },
      relationStateComplete: assessment.relationStateComplete,
      relationCounts: relationGroups,
    };
  }).sort((a, b) => a.venueId.localeCompare(b.venueId));

  const duplicateIds = records.length - new Set(records.map((record) => record.venueId)).size;
  if (duplicateIds !== 0) throw new Error("Venue audit returned duplicate Canonical IDs.");
  if (records.some((record) => !["keep", "exclude", "review"].includes(record.decision))) {
    throw new Error("Venue audit produced a missing eligibility decision.");
  }
  if (records.some((record) => !record.relationStateComplete)) {
    throw new Error("Venue audit produced an incomplete relation state.");
  }

  const benchmarkResult = buildBenchmarkResult(records, benchmark);
  const counts = { keep: 0, exclude: 0, review: 0 };
  const reasonCounts = {};
  const relationImpact = {
    serviceProtection: { keep: 0, exclude: 0, review: 0 },
    auditHistory: { keep: 0, exclude: 0, review: 0 },
  };
  const relationTotals = { serviceProtection: {}, auditHistory: {} };
  const confidenceCounts = { high: 0, medium: 0, low: 0 };
  const discoveryRootCounts = {};
  const directTypeCounts = {};
  const transitionMatrix = emptyTransitionMatrix();
  const identityConflicts = { multipleQids: 0, conflictingEvidence: 0 };
  const evidenceSourceCounts = {};
  for (const record of records) {
    counts[record.decision] += 1;
    confidenceCounts[record.confidence] += 1;
    reasonCounts[record.reasonCode] = (reasonCounts[record.reasonCode] || 0) + 1;
    for (const category of ["serviceProtection", "auditHistory"]) {
      const categoryCounts = record.relationCounts[category];
      if (Object.values(categoryCounts).some((value) => value > 0)) relationImpact[category][record.decision] += 1;
      for (const [key, count] of Object.entries(categoryCounts)) {
        relationTotals[category][key] = (relationTotals[category][key] || 0) + count;
      }
    }
    for (const rootId of record.discoveryRootIds) discoveryRootCounts[rootId] = (discoveryRootCounts[rootId] || 0) + 1;
    for (const typeId of record.directTypeIds) directTypeCounts[typeId] = (directTypeCounts[typeId] || 0) + 1;
    if (record.identityConflicts.multipleQids) identityConflicts.multipleQids += 1;
    if (record.identityConflicts.conflictingEvidence) identityConflicts.conflictingEvidence += 1;
    for (const source of record.evidenceSources) evidenceSourceCounts[source] = (evidenceSourceCounts[source] || 0) + 1;
    if (record.previousDecision) transitionMatrix[record.previousDecision][record.decision] += 1;
  }
  const checksumCore = { policyVersion: VENUE_ELIGIBILITY_POLICY_VERSION, records };
  const checksum = stableChecksum(checksumCore);
  return {
    manifest: { policyVersion: VENUE_ELIGIBILITY_POLICY_VERSION, generatedAt, records, checksum },
    summary: {
      policyVersion: VENUE_ELIGIBILITY_POLICY_VERSION,
      generatedAt,
      total: records.length,
      counts,
      reasonCounts,
      confidenceCounts,
      transitionMatrix,
      changedFromPrevious: records.filter((record) => record.previousDecision && record.previousDecision !== record.decision).length,
      identityConflicts,
      evidenceSourceCounts,
      relationImpact,
      relationTotals,
      discoveryRootCounts,
      topDirectTypeCounts: Object.entries(directTypeCounts)
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .slice(0, 40)
        .map(([qid, count]) => ({ qid, count })),
      integrity: {
        duplicateVenueIds: duplicateIds,
        missingDecisions: 0,
        incompleteRelationStates: 0,
        partitionMatchesTotal: Object.values(counts).reduce((sum, count) => sum + count, 0) === records.length,
        excludedWithServiceProtection: records.filter((record) =>
          record.decision === "exclude"
          && Object.values(record.relationCounts.serviceProtection).some((count) => count > 0)).length,
      },
      benchmark: {
        ...benchmarkResult,
        automaticKeep: benchmarkResult.expectedKeep.filter((item) => item.decision === "keep").length,
        incorrectlyExcluded: benchmarkResult.expectedKeep.filter((item) => item.decision === "exclude").length,
        automaticExclude: benchmarkResult.expectedExclude.filter((item) => item.decision === "exclude").length,
        incorrectlyKept: benchmarkResult.expectedExclude.filter((item) => item.decision === "keep").length,
        missingExpectedCoverage: benchmarkResult.expectedCoverage.filter((item) => !item.present),
      },
      checksum,
      examples: {
        changed: records.filter((record) => record.previousDecision && record.previousDecision !== record.decision)
          .slice(0, 30).map(({ qids, name, previousDecision, decision, reasonCode, matchedClassIds, evidenceUrls }) =>
            ({ qids, name, previousDecision, decision, reasonCode, matchedClassIds, evidenceUrls })),
        exclude: records.filter((record) => record.decision === "exclude").slice(0, 12)
          .map(({ qids, name, reasonCode, matchedClassIds }) => ({ qids, name, reasonCode, matchedClassIds })),
        review: records.filter((record) => record.decision === "review").slice(0, 12)
          .map(({ qids, name, reasonCode, matchedClassIds }) => ({ qids, name, reasonCode, matchedClassIds })),
      },
    },
  };
}

export function reassessWorkReviewCandidates(candidates, venueRecords) {
  const byName = new Map();
  for (const venue of venueRecords) {
    for (const name of [venue.name, venue.nameEn].filter(Boolean)) {
      const normalized = normalizeVenueIdentity(name);
      if (!normalized) continue;
      byName.set(normalized, [...(byName.get(normalized) || []), venue]);
    }
  }
  const records = candidates.map((candidate) => {
    const normalizedSourceName = normalizeVenueIdentity(candidate.source_venue_name);
    const matches = normalizedSourceName ? (byName.get(normalizedSourceName) || []) : [];
    return {
      ...candidate,
      normalizedSourceName,
      exactVenueMatches: matches.map((venue) => ({ venueId: venue.venueId, name: venue.name, decision: venue.decision })),
      recommendation: matches.length === 1 && matches[0].decision === "keep"
        ? "eligible_for_separate_exact_match_review"
        : matches.length > 1
          ? "ambiguous_exact_name"
          : matches.length === 1
            ? `hold_${matches[0].decision}`
            : "no_exact_name",
    };
  });
  const counts = {};
  for (const record of records) counts[record.recommendation] = (counts[record.recommendation] || 0) + 1;
  return { records, counts };
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

async function run() {
  if (process.argv.slice(2).join(" ") !== "--prod") throw new Error("Exact --prod intent is required.");
  const execute = createSupabaseCliExecutor({
    approvedProjectRef: APPROVED_PROD_PROJECT_REF,
    timeoutMs: 180_000,
    maxBufferBytes: 32 * 1024 * 1024,
  });
  const read = (sql) => execute(["db", "query", sql, "--read-only", APPROVED_PROD_REMOTE_ARGUMENT, "--output-format=json"]);
  const target = read(`select '${APPROVED_PROD_PROJECT_REF}'::text as approved_project_ref;`).rows[0];
  if (target?.approved_project_ref !== APPROVED_PROD_PROJECT_REF) throw new Error("Production target verification failed.");

  const benchmark = JSON.parse(readFileSync(BENCHMARK, "utf8"));
  const previous = JSON.parse(readFileSync(PREVIOUS_PRIVATE_ARTIFACT, "utf8"));
  const venueRows = read(VENUE_QUERY).rows;
  const foreignKeys = read(FOREIGN_KEY_QUERY).rows;
  const relationCountRows = read(buildVenueRelationCountQuery(foreignKeys)).rows;
  const relationCountsByVenue = indexVenueRelationCounts(
    venueRows.map((row) => row.venue_id),
    foreignKeys,
    relationCountRows,
  );
  const generatedAt = new Date().toISOString();
  const { manifest, summary } = buildVenueEligibilityManifest(venueRows, benchmark, generatedAt, {
    previousRecords: previous.records,
    relationCountsByVenue,
  });
  const baseline = read(BASELINE_QUERY).rows[0]?.baseline;
  const workReviewCandidates = read(WORK_REVIEW_QUERY).rows;
  const workReview = reassessWorkReviewCandidates(workReviewCandidates, manifest.records);
  const privateArtifact = {
    target: APPROVED_PROD_PROJECT_REF,
    ...manifest,
    baseline,
    foreignKeys,
    workReviewCandidates: workReview.records,
  };
  const publicSummary = {
    ...summary,
    target: "Production read-only",
    baseline,
    foreignKeyCount: foreignKeys.length,
    workReview: {
      total: workReviewCandidates.length,
      withMatchedVenue: workReviewCandidates.filter((row) => row.matched_venue_id).length,
      withoutMatchedVenue: workReviewCandidates.filter((row) => !row.matched_venue_id).length,
      recommendations: workReview.counts,
    },
    privateArtifact: "artifacts/order3442/venue-eligibility-manifest.v2.json (Git-ignored)",
  };
  writeJson(PRIVATE_ARTIFACT, privateArtifact);
  writeJson(PUBLIC_SUMMARY, publicSummary);
  writeJson(COVERAGE_GAPS, {
    policyVersion: VENUE_ELIGIBILITY_POLICY_VERSION,
    generatedAt,
    gaps: summary.benchmark.missingExpectedCoverage,
    note: "Coverage evidence only. Name/domain matches never authorize identity linking.",
  });
  process.stdout.write(`${JSON.stringify({
    target: APPROVED_PROD_PROJECT_REF,
    readOnly: true,
    total: publicSummary.total,
    counts: publicSummary.counts,
    transitionMatrix: publicSummary.transitionMatrix,
    checksum: publicSummary.checksum,
    foreignKeyCount: publicSummary.foreignKeyCount,
    workReview: publicSummary.workReview,
    privateArtifact: publicSummary.privateArtifact,
  }, null, 2)}\n`);
}

if (process.env.VITEST !== "true") {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : "Venue eligibility audit failed.");
    process.exitCode = 1;
  });
}
