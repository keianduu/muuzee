import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assessVenueEligibilityV3,
  VENUE_ELIGIBILITY_V3_POLICY_VERSION,
} from "../src/lib/wikidata/venue-eligibility-v3.ts";
import {
  APPROVED_PROD_REMOTE_ARGUMENT,
  createSupabaseCliExecutor,
} from "./lib/venue-discovery-inventory-persistence.mjs";
import { APPROVED_PROD_PROJECT_REF } from "./lib/venue-discovery-inventory-generator.mjs";
import { venueEligibilityV3Checksum } from "./lib/venue-eligibility-manifest-v3.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PREVIOUS_ARTIFACT = join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v2.json");
const PRIVATE_ARTIFACT = join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v3.json");
const PUBLIC_SUMMARY = join(ROOT, "data/venue-eligibility/venue-eligibility-summary.v3.json");
const COVERAGE_BENCHMARK = join(ROOT, "data/venue-eligibility/venue-quality-benchmark.v3.json");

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

export const VENUE_QUERY = `with wikidata as (
  select
    sr.venue_id,
    array_agg(distinct sr.external_id order by sr.external_id)
      filter (where sr.external_id ~ '^Q[0-9]+$') as qids,
    array_agg(distinct direct_type.value order by direct_type.value)
      filter (where direct_type.value ~ '^Q[0-9]+$') as direct_type_ids,
    array_agg(distinct discovery_root.value order by discovery_root.value)
      filter (where discovery_root.value ~ '^Q[0-9]+$') as discovery_root_ids,
    max(nullif(sr.raw_payload #>> '{normalized,countryCode}', '')) as country_code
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
  coalesce(w.country_code, 'JP') as country_code,
  coalesce(w.qids, '{}'::text[]) as qids,
  coalesce(w.direct_type_ids, '{}'::text[]) as direct_type_ids,
  coalesce(w.discovery_root_ids, '{}'::text[]) as discovery_root_ids
from public.venues v
left join wikidata w on w.venue_id = v.id
order by v.id;`;

export const FOREIGN_KEY_QUERY = `select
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

function arrayValue(value) {
  if (Array.isArray(value)) return value.map(String);
  if (value === null || value === undefined || value === "{}") return [];
  if (typeof value === "string" && value.startsWith("{") && value.endsWith("}")) {
    return value.slice(1, -1).split(",").filter(Boolean).map((item) => item.replace(/^"|"$/g, ""));
  }
  throw new Error("Unexpected PostgreSQL array representation.");
}

function safeIdentifier(value) {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) throw new Error(`Unsafe schema identifier: ${value}`);
  return value;
}

function relationKey(row) {
  return `${row.table_name}.${row.column_name}`;
}

export function buildVenueRelationCountQuery(foreignKeys) {
  if (!foreignKeys.length) throw new Error("Venue foreign-key metadata is empty.");
  return foreignKeys.map((row) => {
    const schema = safeIdentifier(row.schema_name);
    const table = safeIdentifier(row.table_name);
    const column = safeIdentifier(row.column_name);
    return `select '${relationKey(row)}'::text as relation_key, ${column}::text as venue_id, count(*)::integer as relation_count
from ${schema}.${table}
where ${column} is not null
group by ${column}`;
  }).join("\nunion all\n");
}

export function indexVenueRelationCounts(venueIds, foreignKeys, countRows) {
  const keys = foreignKeys.map(relationKey);
  if (new Set(keys).size !== keys.length) throw new Error("Duplicate Venue foreign-key metadata.");
  const byVenue = new Map(venueIds.map((venueId) => [venueId, {
    all: Object.fromEntries(keys.map((key) => [key, 0])),
    serviceProtection: {},
    auditHistory: {},
  }]));
  const metadata = new Map(foreignKeys.map((row) => [relationKey(row), row]));
  for (const countRow of countRows) {
    const foreignKey = metadata.get(countRow.relation_key);
    if (!foreignKey) throw new Error(`Unknown Venue relation key: ${countRow.relation_key}`);
    const venue = byVenue.get(countRow.venue_id);
    if (!venue) throw new Error(`Venue relation references unknown Canonical: ${countRow.venue_id}`);
    const count = Number(countRow.relation_count);
    if (!Number.isFinite(count) || count < 0) throw new Error(`Invalid relation count: ${countRow.relation_key}`);
    venue.all[countRow.relation_key] = count;
  }
  for (const venue of byVenue.values()) {
    for (const foreignKey of foreignKeys) {
      const key = relationKey(foreignKey);
      const group = SERVICE_RELATION_TABLES.has(foreignKey.table_name) ? "serviceProtection" : "auditHistory";
      venue[group][key] = venue.all[key];
    }
  }
  return byVenue;
}

function total(values) {
  return Object.values(values).reduce((sum, value) => sum + Number(value || 0), 0);
}

function emptyTransitionMatrix() {
  return Object.fromEntries(["keep", "exclude", "review"].map((from) => [from, { keep: 0, exclude: 0, review: 0 }]));
}

function normalizeName(value) {
  return String(value || "").normalize("NFKC").toLowerCase().replace(/[\s・･\-–—_'’\"“”()（）［］\[\]]+/g, "");
}

export function buildOfficialEvidenceIndex(benchmark) {
  const byQid = new Map();
  const byName = new Map();
  for (const item of benchmark.japan || []) {
    if (item.qid) byQid.set(item.qid, item);
    const name = normalizeName(item.name);
    if (name) byName.set(name, [...(byName.get(name) || []), item]);
  }
  return { byQid, byName };
}

function officialEvidenceForRow(row, qids, index) {
  const qidMatch = qids.map((qid) => index.byQid.get(qid)).find(Boolean);
  if (qidMatch) return { evidenceUrls: [qidMatch.evidenceUrl], matchBasis: "qid" };
  const nameMatches = [row.name, row.name_en].flatMap((name) => index.byName.get(normalizeName(name)) || []);
  if (nameMatches.length === 1) return { evidenceUrls: [nameMatches[0].evidenceUrl], matchBasis: "normalized_name" };
  return null;
}

export function buildVenueEligibilityV3Manifest(rows, previousRecords, foreignKeys, relationCountsByVenue, generatedAt, options = {}) {
  const previous = new Map(previousRecords.map((record) => [record.venueId, record]));
  const evidenceIndex = buildOfficialEvidenceIndex(options.coverageBenchmark || { japan: [] });
  const records = rows.map((row) => {
    const relations = relationCountsByVenue.get(row.venue_id);
    if (!relations) throw new Error(`Missing relation state: ${row.venue_id}`);
    const qids = arrayValue(row.qids);
    const directTypeIds = arrayValue(row.direct_type_ids);
    const discoveryRootIds = arrayValue(row.discovery_root_ids);
    const result = assessVenueEligibilityV3({
      qids,
      directTypeIds,
      discoveryRootIds,
      countryCode: row.country_code,
      relationCounts: relations.serviceProtection,
      relationCountsComplete: true,
      officialArtEvidence: officialEvidenceForRow(row, qids, evidenceIndex),
    });
    const prior = previous.get(row.venue_id);
    const serviceProtectionTotal = total(relations.serviceProtection);
    const auditHistoryTotal = total(relations.auditHistory);
    return {
      venueId: row.venue_id,
      qids,
      name: row.name,
      nameEn: row.name_en,
      venueType: row.venue_type,
      publicationStatus: row.publication_status,
      officialUrl: row.official_url,
      countryCode: row.country_code,
      directTypeIds,
      discoveryRootIds,
      previousDecision: prior?.decision || null,
      decision: result.decision,
      transition: prior ? `${prior.decision}->${result.decision}` : `new->${result.decision}`,
      transitionReason: result.reasonCode,
      facilityCategory: result.facilityCategory,
      identityEvidence: result.identityEvidence,
      relevanceEvidence: result.relevanceEvidence,
      activityEvidence: result.activityEvidence,
      confidence: result.confidence,
      reasonCode: result.reasonCode,
      matchedClassIds: result.matchedClassIds,
      evidenceUrls: result.evidenceUrls,
      geographicScope: result.geographicScope,
      relationStateComplete: result.relationStateComplete,
      relationCounts: relations,
      relationImpact: {
        hasServiceProtection: serviceProtectionTotal > 0,
        hasAuditHistory: auditHistoryTotal > 0,
        serviceProtectionTotal,
        auditHistoryTotal,
      },
    };
  }).sort((left, right) => left.venueId.localeCompare(right.venueId));

  if (new Set(records.map((record) => record.venueId)).size !== records.length) throw new Error("Venue v3 audit returned duplicate IDs.");
  if (records.some((record) => !record.relationStateComplete)) throw new Error("Venue v3 audit has incomplete relation evidence.");

  const counts = { keep: 0, exclude: 0, review: 0 };
  const currentKeepCategories = {};
  const v3Categories = {};
  const reasonCounts = {};
  const transitionMatrix = emptyTransitionMatrix();
  const relationImpact = { keep: 0, exclude: 0, review: 0 };
  for (const record of records) {
    counts[record.decision] += 1;
    v3Categories[record.facilityCategory] = (v3Categories[record.facilityCategory] || 0) + 1;
    reasonCounts[record.reasonCode] = (reasonCounts[record.reasonCode] || 0) + 1;
    if (record.previousDecision === "keep") currentKeepCategories[record.facilityCategory] = (currentKeepCategories[record.facilityCategory] || 0) + 1;
    if (record.previousDecision) transitionMatrix[record.previousDecision][record.decision] += 1;
    if (record.relationImpact.hasServiceProtection) relationImpact[record.decision] += 1;
  }
  const checksum = venueEligibilityV3Checksum(VENUE_ELIGIBILITY_V3_POLICY_VERSION, records);
  const excludedWithServiceProtection = records.filter((record) => record.decision === "exclude" && record.relationImpact.hasServiceProtection).length;
  return {
    manifest: { policyVersion: VENUE_ELIGIBILITY_V3_POLICY_VERSION, generatedAt, records, checksum },
    summary: {
      policyVersion: VENUE_ELIGIBILITY_V3_POLICY_VERSION,
      generatedAt,
      total: records.length,
      counts,
      reasonCounts,
      transitionMatrix,
      currentKeepCategories,
      v3Categories,
      changedFromV2: records.filter((record) => record.previousDecision !== record.decision).length,
      relationImpact,
      foreignKeyCount: foreignKeys.length,
      integrity: {
        duplicateVenueIds: 0,
        missingDecisions: records.filter((record) => !record.decision).length,
        incompleteRelationStates: 0,
        partitionMatchesTotal: Object.values(counts).reduce((sum, count) => sum + count, 0) === records.length,
        excludedWithServiceProtection,
      },
      checksum,
      representativeChanges: records
        .filter((record) => record.previousDecision !== record.decision)
        .slice(0, 40)
        .map(({ qids, name, previousDecision, decision, facilityCategory, reasonCode, directTypeIds, relationImpact: impact }) => ({
          qids, name, previousDecision, decision, facilityCategory, reasonCode, directTypeIds, relationImpact: impact,
        })),
    },
  };
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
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
  const previous = JSON.parse(readFileSync(PREVIOUS_ARTIFACT, "utf8"));
  const coverageBenchmark = JSON.parse(readFileSync(COVERAGE_BENCHMARK, "utf8"));
  const rows = read(VENUE_QUERY).rows;
  const foreignKeys = read(FOREIGN_KEY_QUERY).rows;
  const countRows = read(buildVenueRelationCountQuery(foreignKeys)).rows;
  const relationCounts = indexVenueRelationCounts(rows.map((row) => row.venue_id), foreignKeys, countRows);
  const generatedAt = new Date().toISOString();
  const { manifest, summary } = buildVenueEligibilityV3Manifest(rows, previous.records, foreignKeys, relationCounts, generatedAt, { coverageBenchmark });
  writeJson(PRIVATE_ARTIFACT, { target: APPROVED_PROD_PROJECT_REF, readOnly: true, foreignKeys, ...manifest });
  writeJson(PUBLIC_SUMMARY, {
    ...summary,
    target: "Production read-only",
    activeProductionPolicyUnchanged: "2026-12-01.2",
    activeProductionChecksumUnchanged: "8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416",
    privateArtifact: "artifacts/order3442/venue-eligibility-manifest.v3.json (Git-ignored)",
  });
  process.stdout.write(`${JSON.stringify({
    target: APPROVED_PROD_PROJECT_REF,
    readOnly: true,
    policyVersion: manifest.policyVersion,
    total: summary.total,
    counts: summary.counts,
    transitionMatrix: summary.transitionMatrix,
    checksum: summary.checksum,
    foreignKeyCount: summary.foreignKeyCount,
    excludedWithServiceProtection: summary.integrity.excludedWithServiceProtection,
  }, null, 2)}\n`);
}

if (process.env.VITEST !== "true" && fileURLToPath(import.meta.url) === process.argv[1]) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : "Venue precision v3 audit failed.");
    process.exitCode = 1;
  });
}
