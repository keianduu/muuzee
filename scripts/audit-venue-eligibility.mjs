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
const PRIVATE_ARTIFACT = join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v1.json");
const PUBLIC_SUMMARY = join(ROOT, "data/venue-eligibility/venue-eligibility-summary.v1.json");
const BENCHMARK = join(ROOT, "data/venue-eligibility/venue-quality-benchmark.v1.json");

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
), holdings as (
  select venue_id, count(*)::integer as count from public.collection_holdings group by venue_id
), presentations as (
  select venue_id, count(*)::integer as count from public.work_presentations group by venue_id
), work_candidates as (
  select matched_venue_id as venue_id, count(*)::integer as count
  from public.work_import_candidates where matched_venue_id is not null group by matched_venue_id
), occurrences as (
  select venue_id, count(*)::integer as count from public.exhibition_occurrences group by venue_id
), media as (
  select venue_id, count(*)::integer as count from public.media_assets where venue_id is not null group by venue_id
), personal as (
  select venue_id, count(*)::integer as count from (
    select venue_id from public.user_saved_items where venue_id is not null
    union all select venue_id from public.user_seen_items where venue_id is not null
    union all select venue_id from public.user_favorite_items where venue_id is not null
  ) actions group by venue_id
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
  coalesce(w.discovery_root_ids, '{}'::text[]) as discovery_root_ids,
  coalesce(h.count, 0) as collection_holdings,
  coalesce(p.count, 0) as work_presentations,
  coalesce(c.count, 0) as work_candidates,
  coalesce(o.count, 0) as exhibition_occurrences,
  coalesce(m.count, 0) as media_assets,
  coalesce(a.count, 0) as personal_actions
from public.venues v
left join wikidata w on w.venue_id = v.id
left join holdings h on h.venue_id = v.id
left join presentations p on p.venue_id = v.id
left join work_candidates c on c.venue_id = v.id
left join occurrences o on o.venue_id = v.id
left join media m on m.venue_id = v.id
left join personal a on a.venue_id = v.id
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

function relationCounts(row) {
  return {
    collectionHoldings: Number(row.collection_holdings),
    workPresentations: Number(row.work_presentations),
    workCandidates: Number(row.work_candidates),
    exhibitionOccurrences: Number(row.exhibition_occurrences),
    mediaAssets: Number(row.media_assets),
    personalActions: Number(row.personal_actions),
  };
}

export function buildVenueEligibilityManifest(rows, benchmark, generatedAt) {
  const records = rows.map((row) => {
    const qids = arrayValue(row.qids);
    const directTypeIds = arrayValue(row.direct_type_ids);
    const discoveryRootIds = arrayValue(row.discovery_root_ids);
    const relations = relationCounts(row);
    const assessment = assessVenueEligibility({ qids, directTypeIds, discoveryRootIds, relationCounts: relations });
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
      confidence: assessment.confidence,
      reasonCode: assessment.reasonCode,
      matchedClassIds: assessment.matchedClassIds,
      evidenceUrls: assessment.evidenceUrls,
      relationCounts: relations,
    };
  }).sort((a, b) => a.venueId.localeCompare(b.venueId));

  const duplicateIds = records.length - new Set(records.map((record) => record.venueId)).size;
  if (duplicateIds !== 0) throw new Error("Venue audit returned duplicate Canonical IDs.");
  if (records.some((record) => !["keep", "exclude", "review"].includes(record.decision))) {
    throw new Error("Venue audit produced a missing eligibility decision.");
  }

  const byQid = new Map(records.flatMap((record) => record.qids.map((qid) => [qid, record])));
  const positiveBenchmark = benchmark.expectedKeep.map((item) => {
    const record = byQid.get(item.qid);
    return { ...item, present: Boolean(record), decision: record?.decision || "missing", reasonCode: record?.reasonCode || null };
  });
  const normalizedNames = new Set(records.flatMap((record) => [record.name, record.nameEn].filter(Boolean).map((name) => String(name).trim().toLowerCase())));
  const coverageBenchmark = benchmark.expectedCoverage.map((item) => ({
    ...item,
    presentByExactName: normalizedNames.has(item.name.toLowerCase()),
  }));
  const counts = { keep: 0, exclude: 0, review: 0 };
  const reasonCounts = {};
  const relationImpact = { keep: 0, exclude: 0, review: 0 };
  const confidenceCounts = { high: 0, medium: 0, low: 0 };
  const discoveryRootCounts = {};
  const directTypeCounts = {};
  for (const record of records) {
    counts[record.decision] += 1;
    confidenceCounts[record.confidence] += 1;
    reasonCounts[record.reasonCode] = (reasonCounts[record.reasonCode] || 0) + 1;
    if (Object.values(record.relationCounts).some((value) => value > 0)) relationImpact[record.decision] += 1;
    for (const rootId of record.discoveryRootIds) discoveryRootCounts[rootId] = (discoveryRootCounts[rootId] || 0) + 1;
    for (const typeId of record.directTypeIds) directTypeCounts[typeId] = (directTypeCounts[typeId] || 0) + 1;
  }
  const checksumCore = { policyVersion: VENUE_ELIGIBILITY_POLICY_VERSION, records };
  const checksum = stableChecksum(checksumCore);
  const manifestCore = { policyVersion: VENUE_ELIGIBILITY_POLICY_VERSION, generatedAt, records };
  return {
    manifest: { ...manifestCore, checksum },
    summary: {
      policyVersion: VENUE_ELIGIBILITY_POLICY_VERSION,
      generatedAt,
      total: records.length,
      counts,
      reasonCounts,
      confidenceCounts,
      relationImpact,
      discoveryRootCounts,
      topDirectTypeCounts: Object.entries(directTypeCounts).sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])).slice(0, 30).map(([qid, count]) => ({ qid, count })),
      integrity: { duplicateVenueIds: duplicateIds, missingDecisions: 0, partitionMatchesTotal: Object.values(counts).reduce((sum, count) => sum + count, 0) === records.length },
      benchmark: {
        expectedKeep: positiveBenchmark,
        automaticKeep: positiveBenchmark.filter((item) => item.decision === "keep").length,
        reviewNotExcluded: positiveBenchmark.filter((item) => item.decision === "review").length,
        incorrectlyExcluded: positiveBenchmark.filter((item) => item.decision === "exclude").length,
        missingExpectedCoverage: coverageBenchmark.filter((item) => !item.presentByExactName),
      },
      checksum,
      examples: {
        exclude: records.filter((record) => record.decision === "exclude").slice(0, 12).map(({ qids, name, reasonCode, matchedClassIds }) => ({ qids, name, reasonCode, matchedClassIds })),
        review: records.filter((record) => record.decision === "review").slice(0, 12).map(({ qids, name, reasonCode, matchedClassIds }) => ({ qids, name, reasonCode, matchedClassIds })),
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
      const matches = byName.get(normalized) || [];
      matches.push(venue);
      byName.set(normalized, matches);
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
  const execute = createSupabaseCliExecutor({ approvedProjectRef: APPROVED_PROD_PROJECT_REF, timeoutMs: 180_000, maxBufferBytes: 32 * 1024 * 1024 });
  const read = (sql) => execute(["db", "query", sql, "--read-only", APPROVED_PROD_REMOTE_ARGUMENT, "--output-format=json"]);
  const target = read(`select '${APPROVED_PROD_PROJECT_REF}'::text as approved_project_ref;`).rows[0];
  if (target?.approved_project_ref !== APPROVED_PROD_PROJECT_REF) throw new Error("Production target verification failed.");
  const benchmark = JSON.parse(readFileSync(BENCHMARK, "utf8"));
  const generatedAt = new Date().toISOString();
  const { manifest, summary } = buildVenueEligibilityManifest(read(VENUE_QUERY).rows, benchmark, generatedAt);
  const baseline = read(BASELINE_QUERY).rows[0]?.baseline;
  const foreignKeys = read(FOREIGN_KEY_QUERY).rows;
  const workReviewCandidates = read(WORK_REVIEW_QUERY).rows;
  const workReview = reassessWorkReviewCandidates(workReviewCandidates, manifest.records);
  const privateArtifact = { target: APPROVED_PROD_PROJECT_REF, ...manifest, baseline, foreignKeys, workReviewCandidates: workReview.records };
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
    privateArtifact: "artifacts/order3442/venue-eligibility-manifest.v1.json (Git-ignored)",
  };
  writeJson(PRIVATE_ARTIFACT, privateArtifact);
  writeJson(PUBLIC_SUMMARY, publicSummary);
  process.stdout.write(`${JSON.stringify({
    target: APPROVED_PROD_PROJECT_REF,
    readOnly: true,
    total: publicSummary.total,
    counts: publicSummary.counts,
    checksum: publicSummary.checksum,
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
