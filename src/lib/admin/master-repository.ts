import { randomUUID } from "node:crypto";
import { createSupabaseAdminClient, hasSupabaseAdminEnvironment } from "@/lib/supabase/admin";
import { slugify } from "./slug";
import { calculateCompleteness } from "./master-completeness";
import { buildCsvPreview, parseCsv, summarizeCsvPreview, type CsvPreviewRow } from "./master-csv";
import { MASTER_CONFIGS, type MasterEntity, type MasterStatus } from "./master-config";
import { normalizeMasterValues, valuesEqual, type MasterValues } from "./master-validation";
import { compareVenueQuality, effectiveVenueTier, tiersForFilter, VENUE_PRIORITY_TIERS, VENUE_TIER_TARGETS, venueQuality, type VenuePriorityTier } from "./venue-priority";
import { ARTIST_PRIORITY_TIERS, artistQuality, effectiveArtistTier, tiersForArtistFilter, type ArtistPriorityTier } from "./artist-priority";
import { normalizeIdentity } from "@/lib/work-collection/mapping";
import { hasWorkTitle } from "@/lib/work-title";
import { resolveVenue } from "@/lib/venue-resolution/shared";
import { normalizePublicationStatus } from "./master-list-state";
import { createVenueWithEligibility, isVenueEligibilitySchemaMissing } from "@/lib/wikidata/venue-eligibility-ledger";
import { countImageCandidatesByOwner, countRowsByOwner } from "./admin-list-relations";

export type MasterRecord = Record<string, unknown> & {
  id: string;
  slug: string;
  publication_status: MasterStatus;
  created_at: string;
  updated_at: string;
};

export type MasterListOptions = {
  q?: string;
  status?: string;
  type?: string;
  active?: string;
  image?: string;
  imageIssue?: string;
  coordinates?: string;
  source?: string;
  match?: string;
  completeness?: string;
  tier?: string;
  nationality?: string;
  artistRelation?: string;
  holdingRelation?: string;
  presentation?: string;
  eligibility?: string;
  page?: number;
  pageSize?: number;
};

export type MasterListResult = {
  rows: Array<MasterRecord & { completeness?: ReturnType<typeof calculateCompleteness>; signedImageUrl?: string | null }>;
  total: number;
  allTotal: number;
  page: number;
  pageSize: number;
  totalPages: number;
  configured: boolean;
  error: string | null;
  qualityDashboard?: VenueQualityDashboard | ArtistQualityDashboard;
};

export type VenueQualityDashboard = {
  kind: "venue";
  tiers: Array<{ tier: VenuePriorityTier; count: number; averageCompleteness: number; target: number; met: number; unmet: number }>;
  selected: { label: string; count: number; averageCompleteness: number };
  priorityTotal: number;
  priorityTargetUnmet: number;
  multipleQidCandidates: number;
  missing: Record<"address" | "postalCode" | "coordinates" | "officialUrl" | "openingHours" | "closedDays" | "access" | "description" | "imageCandidate" | "primaryImage" | "approvedImage", number>;
  images: { candidatePresent: number; primary: number; rightsUnknown: number; approved: number; none: number; multipleCandidates: number };
  queue: Array<{ id: string; name: string; tier: VenuePriorityTier; completeness: number; missing: string[] }>;
};

export type ArtistQualityDashboard = {
  kind: "artist";
  tiers: Array<{ tier: ArtistPriorityTier; count: number; averageCompleteness: number; complete: number; incomplete: number }>;
  selected: { label: string; count: number; averageCompleteness: number };
  missing: Record<"name" | "nameEn" | "nationality" | "primaryImage", number>;
};

const VENUE_ELIGIBILITY_DETAIL_SELECT = "venue_eligibility_decisions(id,decision,reason_code,evidence,policy_version,manifest_checksum,decision_origin,effective_at,is_current,created_at)";

export const MASTER_DETAIL_CORE_SELECTS: Record<MasterEntity, string> = {
  venues: `*, media_assets(id,is_primary,rights_status), venue_field_sources(field_name,source,source_url,is_current), venue_tags(tag_id,tags(id,type,name,slug)), ${VENUE_ELIGIBILITY_DETAIL_SELECT}, source_records!source_records_venue_id_fkey(id,external_id,source_url,data_sources(name,key),source_image_candidates(id,is_active,review_status,rights_status,discovery_source)), exhibition_occurrences(id,start_date,end_date,exhibition_id,relation_status,visibility_status,visibility_overridden,hidden_reason,visibility_updated_at,exhibitions(id,title,publication_status)), collection_holdings(id,work_id,holding_type,source,source_url,visibility_status,visibility_overridden,hidden_reason,visibility_updated_at,works(id,title,title_ja,title_en,title_original,original_language))`,
  artists: "*, media_assets(id,is_primary,rights_status), artist_field_sources(field_name,source,source_url,is_current), artist_tags(tag_id,tags(id,type,name,slug)), source_records!source_records_artist_id_fkey(id,external_id,source_url,data_sources(name,key),source_image_candidates(id,is_active,review_status,rights_status,discovery_source)), exhibition_artists(id,exhibition_id,role,exhibitions(id,title,publication_status)), work_artists(id,work_id,role,works(id,title,title_ja,title_en,title_original,original_language,publication_status))",
  works: "*, media_assets(id,is_primary,rights_status), work_field_sources(field_name,source,source_url,is_current), work_tags(tag_id,tags(id,type,name,slug)), source_records!source_records_work_id_fkey(id,external_id,source_url,data_sources(name,key),source_image_candidates(id,is_active,review_status,rights_status,discovery_source)), work_artists(id,artist_id,role,source,source_url,source_record_id,verified_at,visibility_status,visibility_overridden,hidden_reason,visibility_updated_at,artists(id,name)), collection_holdings(id,venue_id,holding_type,inventory_number,source,source_url,source_record_id,verified_at,visibility_status,visibility_overridden,hidden_reason,visibility_updated_at,venues(id,name)), work_presentations(id,venue_id,presentation_type,status,start_date,end_date,source,source_url,venues(id,name))",
};

const MASTER_DETAIL_COMPATIBILITY_SELECTS: Record<MasterEntity, string> = {
  ...MASTER_DETAIL_CORE_SELECTS,
  venues: MASTER_DETAIL_CORE_SELECTS.venues.replace(`, ${VENUE_ELIGIBILITY_DETAIL_SELECT}`, ""),
};

export const MASTER_DETAIL_DATA_SELECTS: Record<MasterEntity, string> = {
  venues: "id, venue_field_sources(*), venue_coordinate_candidates(*), source_records!source_records_venue_id_fkey(*, data_sources(name,key), source_image_candidates(*)), venue_external_match_candidates(*)",
  artists: "id, artist_field_sources(*), source_records!source_records_artist_id_fkey(*, data_sources(name,key), source_image_candidates(*)), artist_external_match_candidates(*)",
  works: "id, work_field_sources(*), source_records!source_records_work_id_fkey(*, data_sources(name,key), source_image_candidates(*))",
};

// Deployment compatibility only: Phase D applies the database migration before
// the reviewed application deployment becomes active, but a build may briefly
// execute against the previous RPC contract. Keep the former bounded page-row
// query until every remote target has 202612010002.
export const MASTER_LIST_COMPATIBILITY_SELECTS: Record<MasterEntity, string> = {
  venues: "*, media_assets(id,is_primary,rights_status,storage_path), source_records!source_records_venue_id_fkey(id,data_sources(key),source_image_candidates(id,is_active,review_status,rights_status)), venue_external_match_candidates(id,status), exhibition_occurrences(id), collection_holdings(id)",
  artists: "*, media_assets(id,is_primary,rights_status,storage_path), source_records!source_records_artist_id_fkey(id,source_image_candidates(id,is_active,review_status,rights_status)), artist_external_match_candidates(id,status), exhibition_artists(id), work_artists(id)",
  works: "*, media_assets(id,is_primary,rights_status,storage_path), work_artists(id,artist_id,artists(id,name)), collection_holdings(id,venue_id,venues(id,name)), work_presentations(id,venue_id,presentation_type,status,venues(id,name))",
};

function asRecords(value: unknown) { return (value || []) as MasterRecord[]; }
function asRecord(value: unknown) { return value as MasterRecord; }

function safeProviderErrorCode(error: unknown) {
  if (!error || typeof error !== "object") return "unknown";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^[A-Z0-9_]{2,32}$/.test(code) ? code : "unknown";
}

type ImageIssueMedia = {
  is_primary?: boolean | null;
  rights_status?: string | null;
  valid_until?: string | null;
};

type ImageIssueCandidate = {
  id?: string | null;
  is_active?: boolean | null;
  review_status?: string | null;
  rights_status?: string | null;
  notes?: string | null;
};

export function masterHasImageIssue(
  issue: string,
  media: ImageIssueMedia[],
  candidates: ImageIssueCandidate[],
  identityMismatchCandidateIds: ReadonlySet<string> = new Set(),
  today = new Date().toISOString().slice(0, 10),
) {
  const relevantCandidates = candidates.filter((candidate) =>
    candidate.is_active === true
    && candidate.review_status !== null
    && candidate.review_status !== "rejected"
    && candidate.rights_status !== null
    && candidate.rights_status !== "rejected");
  switch (issue) {
    case "no_image":
      return media.length === 0 && relevantCandidates.length === 0;
    case "rights_needs_review":
      return media.some((asset) => asset.rights_status === "needs_review")
        || relevantCandidates.some((candidate) => candidate.rights_status === "needs_review");
    case "multiple_candidates":
      return relevantCandidates.length > 1;
    case "primary_missing":
      return !media.some((asset) => asset.is_primary === true);
    case "rights_expired_changed":
      return media.some((asset) => asset.is_primary === true
        && (asset.rights_status !== "approved" || (asset.valid_until !== null && asset.valid_until !== undefined && asset.valid_until < today)));
    case "identity_mismatch":
      return candidates.some((candidate) => candidate.notes?.toLowerCase().includes("identity_mismatch") === true)
        || candidates.some((candidate) => typeof candidate.id === "string" && identityMismatchCandidateIds.has(candidate.id));
    default:
      return false;
  }
}

async function mapInBatches<T, R>(values: T[], batchSize: number, mapper: (value: T) => Promise<R>) {
  const results: R[] = [];
  for (let index = 0; index < values.length; index += batchSize) {
    results.push(...await Promise.all(values.slice(index, index + batchSize).map(mapper)));
  }
  return results;
}

async function listImageExceptionPage(
  db: ReturnType<typeof createSupabaseAdminClient>,
  entity: MasterEntity,
  rpcOptions: Record<string, unknown>,
  page: number,
  pageSize: number,
) {
  const imageIssue = String(rpcOptions.imageIssue || "");
  const baseOptions = { ...rpcOptions };
  delete baseOptions.imageIssue;
  const fetchBasePage = async (basePage: number) => {
    let result = entity === "venues"
      ? await db.rpc("admin_list_venue_ids", { p_options: baseOptions, p_page: basePage, p_page_size: 100 })
      : await db.rpc("admin_list_master_ids", { p_entity: entity, p_options: baseOptions, p_page: basePage, p_page_size: 100 });
    if (entity === "venues" && result.error && isVenueEligibilitySchemaMissing(result.error)) {
      result = await db.rpc("admin_list_master_ids", { p_entity: entity, p_options: baseOptions, p_page: basePage, p_page_size: 100 });
    }
    if (result.error) throw result.error;
    const payload = (result.data || {}) as { ids?: unknown; total?: unknown; allTotal?: unknown };
    return {
      ids: Array.isArray(payload.ids) ? payload.ids.filter((id): id is string => typeof id === "string") : [],
      total: Number(payload.total) || 0,
      allTotal: Number(payload.allTotal) || 0,
    };
  };

  const first = await fetchBasePage(1);
  if (first.total > 10_000) throw Object.assign(new Error("Image exception scope exceeds the safe bound."), { code: "SCOPE_BOUND" });
  const remainingPages = Array.from({ length: Math.max(0, Math.ceil(first.total / 100) - 1) }, (_, index) => index + 2);
  const rest = await mapInBatches(remainingPages, 8, fetchBasePage);
  const orderedIds = [...first.ids, ...rest.flatMap((result) => result.ids)];
  const ownerKey = MASTER_CONFIGS[entity].ownerKey;
  const mediaByOwner = new Map<string, ImageIssueMedia[]>();
  const candidatesByOwner = new Map<string, ImageIssueCandidate[]>();
  const candidateOwner = new Map<string, string>();
  const chunks = Array.from({ length: Math.ceil(orderedIds.length / 250) }, (_, index) => orderedIds.slice(index * 250, (index + 1) * 250));

  await mapInBatches(chunks, 4, async (ids) => {
    const [{ data: mediaData, error: mediaError }, { data: sourceData, error: sourceError }] = await Promise.all([
      db.from("media_assets").select(`${ownerKey},is_primary,rights_status,valid_until`).in(ownerKey, ids),
      db.from("source_records").select(`${ownerKey},source_image_candidates(id,is_active,review_status,rights_status,notes)`).in(ownerKey, ids),
    ]);
    if (mediaError) throw mediaError;
    if (sourceError) throw sourceError;
    for (const row of (mediaData || []) as Array<Record<string, unknown>>) {
      const ownerId = row[ownerKey];
      if (typeof ownerId !== "string") continue;
      const values = mediaByOwner.get(ownerId) || [];
      values.push({ is_primary: row.is_primary as boolean | null, rights_status: row.rights_status as string | null, valid_until: row.valid_until as string | null });
      mediaByOwner.set(ownerId, values);
    }
    for (const row of (sourceData || []) as Array<Record<string, unknown>>) {
      const ownerId = row[ownerKey];
      if (typeof ownerId !== "string") continue;
      const nested = Array.isArray(row.source_image_candidates) ? row.source_image_candidates as ImageIssueCandidate[] : [];
      if (!nested.length) continue;
      const values = candidatesByOwner.get(ownerId) || [];
      values.push(...nested);
      candidatesByOwner.set(ownerId, values);
      for (const candidate of nested) if (typeof candidate.id === "string") candidateOwner.set(candidate.id, ownerId);
    }
  });

  const mismatchCandidateIds = new Set<string>();
  if (imageIssue === "identity_mismatch" && candidateOwner.size) {
    const candidateIds = [...candidateOwner.keys()];
    const eventChunks = Array.from({ length: Math.ceil(candidateIds.length / 500) }, (_, index) => candidateIds.slice(index * 500, (index + 1) * 500));
    await mapInBatches(eventChunks, 4, async (ids) => {
      const { data, error } = await db.from("media_management_events")
        .select("source_image_candidate_id")
        .in("source_image_candidate_id", ids)
        .eq("details->>reason", "identity_mismatch");
      if (error) throw error;
      for (const row of (data || []) as Array<{ source_image_candidate_id?: string | null }>) {
        if (typeof row.source_image_candidate_id === "string") mismatchCandidateIds.add(row.source_image_candidate_id);
      }
    });
  }

  const matchingIds = orderedIds.filter((id) => masterHasImageIssue(
    imageIssue,
    mediaByOwner.get(id) || [],
    candidatesByOwner.get(id) || [],
    mismatchCandidateIds,
  ));
  const offset = (page - 1) * pageSize;
  return {
    ids: matchingIds.slice(offset, offset + pageSize),
    total: matchingIds.length,
    allTotal: first.allTotal,
  };
}

function normalizeCompatibilityListRows(entity: MasterEntity, rows: MasterRecord[]) {
  if (entity === "venues") {
    return rows.map((row) => ({
      ...row,
      exhibition_count: Array.isArray(row.exhibition_occurrences) ? row.exhibition_occurrences.length : 0,
      work_count: Array.isArray(row.collection_holdings) ? row.collection_holdings.length : 0,
    }));
  }
  if (entity === "artists") {
    return rows.map((row) => ({
      ...row,
      exhibition_count: Array.isArray(row.exhibition_artists) ? row.exhibition_artists.length : 0,
      work_count: Array.isArray(row.work_artists) ? row.work_artists.length : 0,
    }));
  }
  return rows;
}

async function hydrateListRelationCounts(
  db: ReturnType<typeof createSupabaseAdminClient>,
  entity: MasterEntity,
  rows: MasterRecord[],
) {
  if (!rows.length || (entity !== "venues" && entity !== "artists")) return rows;
  const ownerKey = MASTER_CONFIGS[entity].ownerKey;
  const workOwnerKey = entity === "venues" ? "matched_venue_id" : "artist_id";
  const ids = rows.map((row) => row.id);
  const [sources, workCandidates] = await Promise.all([
    db.from("source_records")
      .select(`${ownerKey},source_image_candidates(id,is_active,review_status,rights_status)`)
      .in(ownerKey, ids),
    db.from("work_import_candidates")
      .select(workOwnerKey)
      .in(workOwnerKey, ids),
  ]);
  if (sources.error) throw sources.error;
  if (workCandidates.error) throw workCandidates.error;
  const imageCounts = countImageCandidatesByOwner((sources.data || []) as Array<Record<string, unknown>>, ownerKey);
  const workCandidateCounts = countRowsByOwner((workCandidates.data || []) as Array<Record<string, unknown>>, workOwnerKey);
  return rows.map((row) => ({
    ...row,
    image_candidate_count: imageCounts.get(row.id) || 0,
    work_candidate_count: workCandidateCounts.get(row.id) || 0,
  }));
}

type SignedMasterRecord = MasterRecord & { media_assets: Array<Record<string, unknown>>; signedImageUrl: string | null };

async function signMediaAssets(assets: Array<Record<string, unknown>>, primaryOnly: boolean) {
  const db = createSupabaseAdminClient();
  return Promise.all(assets.map(async (asset) => {
    if (primaryOnly && !asset.is_primary) return asset;
    if (typeof asset.storage_path !== "string") return asset;
    const { data } = await db.storage.from("exhibition-images").createSignedUrl(asset.storage_path, 3600);
    return { ...asset, signedUrl: typeof data?.signedUrl === "string" ? data.signedUrl : null };
  }));
}

async function signPrimaryImages(rows: MasterRecord[]): Promise<SignedMasterRecord[]> {
  const paths = [...new Set(rows.flatMap((row) => ((row.media_assets || []) as Array<Record<string, unknown>>)
    .filter((asset) => asset.is_primary && typeof asset.storage_path === "string")
    .map((asset) => String(asset.storage_path))))];
  const signedByPath = new Map<string, string>();
  if (paths.length) {
    const db = createSupabaseAdminClient();
    const { data } = await db.storage.from("exhibition-images").createSignedUrls(paths, 3600);
    for (const item of data || []) {
      if (typeof item.path === "string" && typeof item.signedUrl === "string") signedByPath.set(item.path, item.signedUrl);
    }
  }
  return rows.map((row) => {
    const assets: Array<Record<string, unknown> & { signedUrl: string | null }> = ((row.media_assets || []) as Array<Record<string, unknown>>).map((asset) => {
      const path = typeof asset.storage_path === "string" ? asset.storage_path : null;
      return { ...asset, signedUrl: path ? signedByPath.get(path) || null : null };
    });
    const primary = assets.find((asset) => asset.is_primary === true);
    return { ...row, media_assets: assets, signedImageUrl: typeof primary?.signedUrl === "string" ? primary.signedUrl : null };
  });
}

async function allVenueQualityRows() {
  const db = createSupabaseAdminClient();
  const rows: MasterRecord[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from("venues").select("id,slug,name,venue_type,is_active,publication_status,updated_at,auto_priority_tier,manual_priority_tier,effective_priority_tier,address,postal_code,latitude,longitude,official_url,description,opening_hours_text,closed_days_text,access_text,media_assets(id,is_primary,rights_status),source_records!source_records_venue_id_fkey(id,data_sources(key),source_image_candidates(id,is_active)),venue_external_match_candidates(id,status)").is("merged_into_venue_id", null).range(offset, offset + 999);
    if (error) throw error;
    rows.push(...asRecords(data));
    if ((data || []).length < 1000) break;
  }
  return rows;
}

async function allArtistQualityRows() {
  const db = createSupabaseAdminClient();
  const rows: MasterRecord[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from("artists").select("id,slug,name,name_en,nationality_country_code,publication_status,updated_at,auto_priority_tier,manual_priority_tier,effective_priority_tier,media_assets(id,is_primary,rights_status),source_records!source_records_artist_id_fkey(id,source_image_candidates(id,is_active,review_status,rights_status))").range(offset, offset + 999);
    if (error) throw error;
    rows.push(...asRecords(data));
    if ((data || []).length < 1000) break;
  }
  return rows;
}

function average(values: number[]) {
  return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : 0;
}

function dashboardFor(rows: MasterRecord[], tierFilter?: string): VenueQualityDashboard {
  const priorityRows = rows.filter((row) => ["A", "B", "C"].includes(effectiveVenueTier(row) || ""));
  const selectedTiers = tiersForFilter(tierFilter);
  const selectedRows = selectedTiers ? rows.filter((row) => selectedTiers.includes(effectiveVenueTier(row)!)) : rows;
  const missingKeys = ["address", "postalCode", "coordinates", "officialUrl", "openingHours", "closedDays", "access", "description", "imageCandidate", "primaryImage", "approvedImage"] as const;
  const missing = Object.fromEntries(missingKeys.map((key) => [key, priorityRows.filter((row) => venueQuality(row).missing[key]).length])) as VenueQualityDashboard["missing"];
  const queue = priorityRows
    .filter((row) => {
      const tier = effectiveVenueTier(row)!;
      return venueQuality(row).completeness.percent < VENUE_TIER_TARGETS[tier];
    })
    .sort(compareVenueQuality)
    .slice(0, 20)
    .map((row) => {
      const quality = venueQuality(row);
      return { id: row.id, name: String(row.name), tier: effectiveVenueTier(row)!, completeness: quality.completeness.percent, missing: quality.completeness.items.filter((item) => !item.met).map((item) => item.label) };
    });
  return {
    kind: "venue",
    tiers: VENUE_PRIORITY_TIERS.map((tier) => {
      const tierRows = rows.filter((row) => effectiveVenueTier(row) === tier);
      const target = VENUE_TIER_TARGETS[tier];
      const met = tierRows.filter((row) => venueQuality(row).completeness.percent >= target).length;
      return { tier, count: tierRows.length, averageCompleteness: average(tierRows.map((row) => venueQuality(row).completeness.percent)), target, met, unmet: tierRows.length - met };
    }),
    selected: { label: tierFilter || "All", count: selectedRows.length, averageCompleteness: average(selectedRows.map((row) => venueQuality(row).completeness.percent)) },
    priorityTotal: priorityRows.length,
    priorityTargetUnmet: priorityRows.filter((row) => venueQuality(row).completeness.percent < VENUE_TIER_TARGETS[effectiveVenueTier(row)!]).length,
    multipleQidCandidates: rows.filter((row) => {
      const hasLinkedWikidata = ((row.source_records || []) as Array<{ data_sources?: { key?: string } }>).some((source) => source.data_sources?.key === "wikidata");
      const candidateCount = ((row.venue_external_match_candidates || []) as Array<{ status?: string }>).filter((candidate) => candidate.status === "candidate").length;
      return !hasLinkedWikidata && candidateCount > 1;
    }).length,
    missing,
    images: {
      candidatePresent: priorityRows.filter((row) => venueQuality(row).candidateCount > 0).length,
      primary: priorityRows.filter((row) => Boolean(venueQuality(row).primary)).length,
      rightsUnknown: priorityRows.filter((row) => venueQuality(row).rightsNeedsReview).length,
      approved: priorityRows.filter((row) => venueQuality(row).approvedPrimary).length,
      none: priorityRows.filter((row) => !venueQuality(row).primary && venueQuality(row).candidateCount === 0).length,
      multipleCandidates: priorityRows.filter((row) => !venueQuality(row).primary && venueQuality(row).candidateCount > 1).length,
    },
    queue,
  };
}

function artistDashboardFor(rows: MasterRecord[], tierFilter?: string): ArtistQualityDashboard {
  const selectedTiers = tiersForArtistFilter(tierFilter);
  const selectedRows = selectedTiers ? rows.filter((row) => selectedTiers.includes(effectiveArtistTier(row)!)) : rows;
  const missingKeys = ["name", "nameEn", "nationality", "primaryImage"] as const;
  return {
    kind: "artist",
    tiers: ARTIST_PRIORITY_TIERS.map((tier) => {
      const tierRows = rows.filter((row) => effectiveArtistTier(row) === tier);
      const complete = tierRows.filter((row) => artistQuality(row).completeness.met === 4).length;
      return { tier, count: tierRows.length, averageCompleteness: average(tierRows.map((row) => artistQuality(row).completeness.percent)), complete, incomplete: tierRows.length - complete };
    }),
    selected: { label: tierFilter || "All", count: selectedRows.length, averageCompleteness: average(selectedRows.map((row) => artistQuality(row).completeness.percent)) },
    missing: Object.fromEntries(missingKeys.map((key) => [key, selectedRows.filter((row) => artistQuality(row).missing[key]).length])) as ArtistQualityDashboard["missing"],
  };
}

export async function getMasterQualityDashboard(entity: "venues" | "artists") {
  if (!hasSupabaseAdminEnvironment()) return null;
  return entity === "venues"
    ? dashboardFor(await allVenueQualityRows())
    : artistDashboardFor(await allArtistQualityRows());
}

export async function listMasters(entity: MasterEntity, options: MasterListOptions = {}): Promise<MasterListResult> {
  const pageSize = [20, 50, 100].includes(Number(options.pageSize)) ? Number(options.pageSize) : 20;
  const page = Math.max(1, Number(options.page) || 1);
  const fallback = { rows: [], total: 0, allTotal: 0, page, pageSize, totalPages: 1, configured: hasSupabaseAdminEnvironment(), error: null };
  if (!hasSupabaseAdminEnvironment()) return { ...fallback, error: "Supabase環境変数が未設定です。" };
  try {
    const db = createSupabaseAdminClient();
    const rpcOptions = Object.fromEntries(
      Object.entries({ ...options, status: normalizePublicationStatus(options.status) })
        .filter(([, value]) => value !== undefined && value !== null && value !== ""),
    );
    delete rpcOptions.page;
    delete rpcOptions.pageSize;
    let { data: pageData, error: pageError } = options.imageIssue
      ? { data: await listImageExceptionPage(db, entity, rpcOptions, page, pageSize), error: null }
      : entity === "venues"
        ? await db.rpc("admin_list_venue_ids", { p_options: rpcOptions, p_page: page, p_page_size: pageSize })
        : await db.rpc("admin_list_master_ids", { p_entity: entity, p_options: rpcOptions, p_page: page, p_page_size: pageSize });
    if (entity === "venues" && pageError && isVenueEligibilitySchemaMissing(pageError)) {
      ({ data: pageData, error: pageError } = await db.rpc("admin_list_master_ids", { p_entity: entity, p_options: rpcOptions, p_page: page, p_page_size: pageSize }));
    }
    if (pageError) throw pageError;
    const pageResult = (pageData || {}) as { ids?: unknown; rows?: unknown; total?: unknown; allTotal?: unknown };
    const pageIds = Array.isArray(pageResult.ids) ? pageResult.ids.filter((id): id is string => typeof id === "string") : [];
    const total = Number(pageResult.total) || 0;
    const allTotal = Number(pageResult.allTotal) || 0;
    let rawRows: MasterRecord[];
    if (Array.isArray(pageResult.rows)) {
      rawRows = asRecords(pageResult.rows);
    } else if (pageIds.length) {
      const { data, error } = await db.from(entity).select(MASTER_LIST_COMPATIBILITY_SELECTS[entity]).in("id", pageIds);
      if (error) throw error;
      const order = new Map(pageIds.map((id, index) => [id, index]));
      rawRows = normalizeCompatibilityListRows(entity, asRecords(data)).sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    } else {
      rawRows = [];
    }
    const rows = await signPrimaryImages(await hydrateListRelationCounts(db, entity, rawRows));
    return { rows, total, allTotal, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)), configured: true, error: null };
  } catch (error) {
    console.error("Admin master list query failed", {
      entity,
      operation: options.imageIssue ? "image_exception_rpc" : "master_list_rpc",
      code: safeProviderErrorCode(error),
    });
    return { ...fallback, configured: true, error: error instanceof Error ? error.message : "Master listの取得に失敗しました。" };
  }
}

export async function getMaster(entity: MasterEntity, id: string) {
  if (!hasSupabaseAdminEnvironment()) return { data: null, error: "Supabase環境変数が未設定です。", configured: false };
  try {
    const db = createSupabaseAdminClient();
    let { data, error } = await db.from(entity).select(MASTER_DETAIL_CORE_SELECTS[entity]).eq("id", id).single();
    if (entity === "venues" && error && isVenueEligibilitySchemaMissing(error)) {
      ({ data, error } = await db.from(entity).select(MASTER_DETAIL_COMPATIBILITY_SELECTS[entity]).eq("id", id).single());
    }
    if (error) throw error;
    const row = asRecord(data);
    return { data: { ...row, completeness: calculateCompleteness(entity, row), signedImageUrl: null }, error: null, configured: true };
  } catch (error) { return { data: null, error: error instanceof Error ? error.message : "Masterの取得に失敗しました。", configured: true }; }
}

export async function getMasterData(entity: MasterEntity, id: string) {
  if (!hasSupabaseAdminEnvironment()) return { data: null, error: "Supabase環境変数が未設定です。", configured: false };
  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.from(entity).select(MASTER_DETAIL_DATA_SELECTS[entity]).eq("id", id).single();
    if (error) throw error;
    return { data: asRecord(data), error: null, configured: true };
  } catch (error) { return { data: null, error: error instanceof Error ? error.message : "Data診断の取得に失敗しました。", configured: true }; }
}

export async function getMasterMedia(entity: MasterEntity, id: string) {
  if (!hasSupabaseAdminEnvironment()) return { data: null, error: "Supabase環境変数が未設定です。", configured: false };
  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.from("media_assets").select("*").eq(MASTER_CONFIGS[entity].ownerKey, id).order("is_primary", { ascending: false }).order("created_at", { ascending: false });
    if (error) throw error;
    return { data: { id, media_assets: await signMediaAssets((data || []) as Array<Record<string, unknown>>, false) }, error: null, configured: true };
  } catch (error) { return { data: null, error: error instanceof Error ? error.message : "画像の取得に失敗しました。", configured: true }; }
}

export async function getMasterListRow(entity: MasterEntity, id: string) {
  if (!hasSupabaseAdminEnvironment()) return { data: null, error: "Supabase環境変数が未設定です。", configured: false };
  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.rpc("admin_master_list_rows", { p_entity: entity, p_ids: [id] });
    let rawRows: MasterRecord[];
    if (!error) {
      rawRows = asRecords(data);
    } else if ((error as { code?: string }).code === "PGRST202") {
      const { data: compatibilityData, error: compatibilityError } = await db
        .from(entity)
        .select(MASTER_LIST_COMPATIBILITY_SELECTS[entity])
        .eq("id", id)
        .single();
      if (compatibilityError) throw compatibilityError;
      rawRows = normalizeCompatibilityListRows(entity, [asRecord(compatibilityData)]);
    } else {
      throw error;
    }
    const [row] = await signPrimaryImages(await hydrateListRelationCounts(db, entity, rawRows));
    if (!row) return { data: null, error: "一覧行が見つかりません。", configured: true };
    return { data: row, error: null, configured: true };
  } catch (error) { return { data: null, error: error instanceof Error ? error.message : "一覧行の取得に失敗しました。", configured: true }; }
}

async function uniqueSlug(entity: MasterEntity, label: string) {
  const db = createSupabaseAdminClient();
  const base = slugify(label).slice(0, 150);
  const { data } = await db.from(entity).select("id").eq("slug", base).maybeSingle();
  return data ? `${base}-${randomUUID().slice(0, 8)}` : base;
}

type ProvenanceContext = {
  source: "manual" | "csv_import" | "official_website" | "trusted_api" | "wikipedia" | "wikidata";
  fieldSourceUrls?: Record<string, string>;
  generatedByAiFields?: string[];
  aiConfidenceByField?: Record<string, "high" | "medium" | "low">;
  aiNotes?: string;
};

async function recordProvenance(entity: MasterEntity, id: string, values: MasterValues, context: ProvenanceContext) {
  const db = createSupabaseAdminClient();
  const config = MASTER_CONFIGS[entity];
  for (const [field, value] of Object.entries(values)) {
    const { error: clearError } = await db.from(config.provenanceTable).update({ is_current: false }).eq(config.ownerKey, id).eq("field_name", field).eq("is_current", true);
    if (clearError) throw clearError;
    const { error } = await db.from(config.provenanceTable).insert({
      [config.ownerKey]: id, field_name: field, source: context.source,
      source_url: context.fieldSourceUrls?.[field] || null, value_snapshot: value,
      generated_by_ai: context.generatedByAiFields?.includes(field) || false,
      ai_confidence: context.aiConfidenceByField?.[field] || null,
      transformation_notes: context.generatedByAiFields?.includes(field) ? context.aiNotes || null : null,
      review_status: context.source === "manual" ? "approved" : "applied", is_current: true,
    });
    if (error) throw error;
  }
}

function entitySpecificValues(entity: MasterEntity, values: MasterValues) {
  const next = { ...values };
  if (entity === "venues") {
    next.normalized_name = slugify(String(values.name || "")).replaceAll("-", "");
    next.normalized_address = values.address ? slugify(String(values.address)).replaceAll("-", "") : null;
    if (values.latitude != null && values.longitude != null) {
      next.coordinate_source = "manual"; next.coordinate_precision = "exact"; next.coordinate_status = "manual";
    }
  }
  return next;
}

export async function createMaster(entity: MasterEntity, input: Record<string, unknown>, context: ProvenanceContext | "manual" | "csv_import" = "manual") {
  const db = createSupabaseAdminClient();
  const config = MASTER_CONFIGS[entity];
  const values = normalizeMasterValues(entity, input);
  values.publication_status = "draft";
  const slug = await uniqueSlug(entity, String(values[config.titleKey]));
  const resolvedContext = typeof context === "string" ? { source: context } : context;
  let data: { id: string };
  if (entity === "venues") {
    data = await createVenueWithEligibility(db, { ...entitySpecificValues(entity, values), slug }, {
      sourceKey: resolvedContext.source,
      externalId: slug,
      reasonCode: "explicit_manual_creation",
      evidence: { operatorBoundary: "admin_manual_creation" },
      decisionOrigin: "manual_admin_creation",
      eventKey: `manual:${slug}`,
    });
  } else {
    const inserted = await db.from(entity).insert({ ...entitySpecificValues(entity, values), slug }).select("id").single();
    if (inserted.error) throw inserted.error;
    data = inserted.data;
  }
  await recordProvenance(entity, data.id, values, typeof context === "string" ? { source: context } : context);
  return data.id as string;
}

export async function updateMaster(entity: MasterEntity, id: string, input: Record<string, unknown>, context: ProvenanceContext | "manual" | "csv_import" = "manual") {
  const db = createSupabaseAdminClient();
  const { data: current, error: currentError } = await db.from(entity).select("*").eq("id", id).single();
  if (currentError || !current) throw currentError || new Error("Masterが見つかりません。");
  const resolvedContext = typeof context === "string" ? { source: context } : context;
  const values = normalizeMasterValues(entity, input, { partial: resolvedContext.source === "official_website" });
  delete values.publication_status;
  const changed = Object.fromEntries(Object.entries(values).filter(([key, value]) => !valuesEqual((current as Record<string, unknown>)[key], value))) as MasterValues;
  if (!Object.keys(changed).length) return [];
  const { error } = await db.from(entity).update(entitySpecificValues(entity, changed)).eq("id", id);
  if (error) throw error;
  await recordProvenance(entity, id, changed, resolvedContext);
  return Object.keys(changed);
}

export async function getCsvPreview(entity: MasterEntity, csv: string) {
  const db = createSupabaseAdminClient();
  const config = MASTER_CONFIGS[entity];
  const inputRows = parseCsv(csv);
  const ids = inputRows.map((row) => String(row.id || "").trim()).filter(Boolean);
  const existing = new Map<string, Record<string, unknown>>();
  const provenance = new Map<string, Array<{ field_name: string; source: string; review_status: string; is_current: boolean }>>();
  if (ids.length) {
    const [masterResult, sourceResult] = await Promise.all([
      db.from(entity).select("*").in("id", ids),
      db.from(config.provenanceTable).select(`${config.ownerKey},field_name,source,source_url,review_status,is_current`).in(config.ownerKey, ids).eq("is_current", true),
    ]);
    if (masterResult.error) throw masterResult.error;
    if (sourceResult.error) throw sourceResult.error;
    for (const row of masterResult.data || []) existing.set(row.id, row as Record<string, unknown>);
    for (const row of sourceResult.data || []) {
      const owner = String((row as Record<string, unknown>)[config.ownerKey]);
      const list = provenance.get(owner) || [];
      list.push(row as { field_name: string; source: string; source_url?: string | null; review_status: string; is_current: boolean });
      provenance.set(owner, list);
    }
  }
  const rows = buildCsvPreview(entity, inputRows, existing, provenance);
  return { rows, summary: summarizeCsvPreview(rows) };
}

export async function executeCsvImport(entity: MasterEntity, rows: CsvPreviewRow[], allowConflicts = false) {
  const result = { created: 0, updated: 0, unchanged: 0, invalid: 0, conflicts: 0, errors: [] as string[] };
  for (const row of rows) {
    try {
      if (row.status === "invalid") { result.invalid += 1; continue; }
      if (row.status === "unchanged") { result.unchanged += 1; continue; }
      const safeValues = !allowConflicts && row.conflicts.length
        ? Object.fromEntries(Object.entries(row.values).filter(([field]) => !row.conflicts.includes(field)))
        : row.values;
      const hasRelationInput = entity === "works" && Boolean(
        row.relationValues?.artistId || row.relationValues?.artistName ||
        row.relationValues?.venueId || row.relationValues?.venueName
      );
      if (row.conflicts.length && !allowConflicts) result.conflicts += row.conflicts.length;
      if (!Object.keys(safeValues).length && !hasRelationInput) { result.unchanged += 1; continue; }
      const context: ProvenanceContext = { source: row.sourceType as ProvenanceContext["source"], fieldSourceUrls: row.fieldSourceUrls, generatedByAiFields: row.generatedByAiFields, aiConfidenceByField: row.aiConfidenceByField, aiNotes: row.aiNotes };
      let masterId = row.id;
      if (row.status === "new") { masterId = await createMaster(entity, safeValues, context); result.created += 1; }
      else if (row.id) {
        const changed = await updateMaster(entity, row.id, safeValues, context);
        if (changed.length || hasRelationInput) result.updated += 1; else result.unchanged += 1;
      }
      if (entity === "works" && masterId && row.relationValues) {
        const relation = row.relationValues;
        const db = createSupabaseAdminClient();
        let artistId = relation.artistId;
        let venueId = relation.venueId;
        if (!artistId && relation.artistName) {
          const { data, error } = await db.from("artists").select("id,name,name_en,aliases"); if (error) throw error;
          const needle = normalizeIdentity(relation.artistName); const matches = (data || []).filter((item) => [item.name, item.name_en, ...(item.aliases || [])].filter(Boolean).some((value) => normalizeIdentity(String(value)) === needle));
          if (matches.length !== 1) throw new Error(`Artist name must resolve uniquely: ${relation.artistName}`); artistId = matches[0].id;
        }
        if (!venueId && relation.venueName) {
          const resolution = await resolveVenue(db, { sourceName: relation.venueName });
          if (resolution.status !== "resolved" || !resolution.venueId) throw new Error(`Venue name must resolve uniquely: ${relation.venueName} (${resolution.reason})`);
          venueId = resolution.venueId;
        }
        if (artistId) {
          const { data: existingArtist, error: artistFindError } = await db.from("work_artists").select("id,visibility_overridden").eq("work_id", masterId).eq("artist_id", artistId).maybeSingle();
          if (artistFindError) throw artistFindError;
          const { data: artistVisibility, error: artistVisibilityError } = await db.rpc("relation_default_visibility", { p_source: row.sourceType, p_assertion_type: "work_artist" });
          if (artistVisibilityError) throw artistVisibilityError;
          const artistValues = { source: row.sourceType, source_url: relation.sourceUrl || null, verified_at: new Date().toISOString() };
          const savedArtist = existingArtist
            ? await db.from("work_artists").update(existingArtist.visibility_overridden ? artistValues : { ...artistValues, visibility_status: artistVisibility === "public" ? "public" : "hidden", hidden_reason: null, visibility_updated_at: new Date().toISOString() }).eq("id", existingArtist.id)
            : await db.from("work_artists").insert({ work_id: masterId, artist_id: artistId, ...artistValues, visibility_status: artistVisibility === "public" ? "public" : "hidden", visibility_overridden: false });
          if (savedArtist.error) throw savedArtist.error;
        }
        if (venueId) {
          const { data: holding, error: holdingFindError } = await db.from("collection_holdings").select("id,visibility_overridden").eq("work_id", masterId).eq("venue_id", venueId).is("inventory_number", null).maybeSingle();
          if (holdingFindError) throw holdingFindError;
          const { data: holdingVisibility, error: holdingVisibilityError } = await db.rpc("relation_default_visibility", { p_source: row.sourceType, p_assertion_type: "collection_holding" });
          if (holdingVisibilityError) throw holdingVisibilityError;
          const holdingValues = { holding_type: relation.holdingType || "collection", source: row.sourceType, source_url: relation.sourceUrl || null, verified_at: new Date().toISOString() };
          const saved = holding
            ? await db.from("collection_holdings").update(holding.visibility_overridden ? holdingValues : { ...holdingValues, visibility_status: holdingVisibility === "public" ? "public" : "hidden", hidden_reason: null, visibility_updated_at: new Date().toISOString() }).eq("id", holding.id)
            : await db.from("collection_holdings").insert({ work_id: masterId, venue_id: venueId, inventory_number: null, ...holdingValues, visibility_status: holdingVisibility === "public" ? "public" : "hidden", visibility_overridden: false });
          if (saved.error) throw saved.error;
          if (relation.presentationType || relation.presentationStatus) {
            const { error } = await db.from("work_presentations").upsert({ work_id: masterId, venue_id: venueId, presentation_type: relation.presentationType || "unknown", status: relation.presentationStatus || "unknown", start_date: relation.presentationStartDate || null, end_date: relation.presentationEndDate || null, source: row.sourceType, source_url: relation.sourceUrl || null, verified_at: new Date().toISOString() }, { onConflict: "work_id,venue_id,presentation_type,start_date" });
            if (error) throw error;
          }
        }
      }
    } catch (error) { result.errors.push(`Line ${row.line}: ${error instanceof Error ? error.message : "Import failed"}`); }
  }
  return result;
}

export async function fetchAllMasters(entity: MasterEntity) {
  const db = createSupabaseAdminClient();
  const rows: MasterRecord[] = [];
  const batch = 1000;
  for (let start = 0; ; start += batch) {
    const select = entity === "works" ? "*,work_artists(artist_id,source_url,artists(name)),collection_holdings(venue_id,holding_type,source_url,venues(name)),work_presentations(presentation_type,status,start_date,end_date,source_url)" : "*";
    const { data, error } = await db.from(entity).select(select).order("id").range(start, start + batch - 1);
    if (error) throw error;
    rows.push(...asRecords(data));
    if ((data || []).length < batch) break;
  }
  return rows;
}

export async function setMasterPublication(entity: MasterEntity, ids: string[], action: "publish" | "unpublish") {
  const db = createSupabaseAdminClient();
  const config = MASTER_CONFIGS[entity];
  const publicationFields = entity === "works" ? "id,title,title_ja,title_en,title_original" : `id,${config.titleKey}`;
  const { data, error } = await db.from(entity).select(publicationFields).in("id", ids);
  if (error) throw error;
  const found = data || [];
  const invalid = found.filter((row) => entity === "works"
    ? !hasWorkTitle(row)
    : !String((row as unknown as Record<string, unknown>)[config.titleKey] || "").trim());
  if (action === "publish" && invalid.length) throw new Error(`${config.label}の必須項目（${config.titleKey}）が不足しています。`);
  if (action === "publish" && entity === "works" && ids.length) {
    const [artists, holdings] = await Promise.all([
      db.from("work_artists").select("work_id").in("work_id", ids),
      db.from("collection_holdings").select("work_id").in("work_id", ids),
    ]);
    if (artists.error) throw artists.error;
    if (holdings.error) throw holdings.error;
    const withArtist = new Set((artists.data || []).map((row) => row.work_id));
    const withHolding = new Set((holdings.data || []).map((row) => row.work_id));
    const incomplete = ids.filter((id) => !withArtist.has(id) || !withHolding.has(id));
    if (incomplete.length) throw new Error("Workの公開にはTitle / Artist Relation / Holding Venueの3項目が必要です。");
  }
  const status = action === "publish" ? "published" : "draft";
  const { error: updateError } = await db.from(entity).update({ publication_status: status }).in("id", ids);
  if (updateError) throw updateError;
  return { count: found.length, status };
}

export async function masterDeleteBlockers(entity: MasterEntity, id: string) {
  const db = createSupabaseAdminClient();
  const checks = entity === "venues"
    ? [["Exhibition occurrences", "exhibition_occurrences", "venue_id"], ["Collection holdings", "collection_holdings", "venue_id"]]
    : entity === "artists"
      ? [["Exhibition relations", "exhibition_artists", "artist_id"], ["Work relations", "work_artists", "artist_id"]]
      : [["Collection holdings", "collection_holdings", "work_id"]];
  const blockers: Array<{ label: string; count: number }> = [];
  for (const [label, table, key] of checks) {
    const { count, error } = await db.from(table).select("id", { count: "exact", head: true }).eq(key, id);
    if (error) throw error;
    if (count) blockers.push({ label, count });
  }
  return blockers;
}

export async function deleteMaster(entity: MasterEntity, id: string) {
  const db = createSupabaseAdminClient();
  const blockers = await masterDeleteBlockers(entity, id);
  if (blockers.length) throw new Error(`関連データがあるため削除できません: ${blockers.map((item) => `${item.label} ${item.count}件`).join("、")}。Unpublish / Archiveを検討してください。`);
  const config = MASTER_CONFIGS[entity];
  const { data: assets, error: assetError } = await db.from("media_assets").select("storage_path").eq(config.ownerKey, id);
  if (assetError) throw assetError;
  const { error } = await db.from(entity).delete().eq("id", id);
  if (error) throw error;
  const paths = (assets || []).map((asset) => asset.storage_path).filter(Boolean);
  if (paths.length) await db.storage.from("exhibition-images").remove(paths);
}

export async function getAdjacentMasters(entity: MasterEntity, row: MasterRecord) {
  const db = createSupabaseAdminClient();
  const config = MASTER_CONFIGS[entity];
  const current = String(row[config.titleKey] || "");
  const [previous, next] = await Promise.all([
    db.from(entity).select(`id,${config.titleKey}`).lt(config.titleKey, current).order(config.titleKey, { ascending: false }).limit(1).maybeSingle(),
    db.from(entity).select(`id,${config.titleKey}`).gt(config.titleKey, current).order(config.titleKey, { ascending: true }).limit(1).maybeSingle(),
  ]);
  return { previous: previous.data, next: next.data };
}

export async function getMasterDashboardCounts() {
  const empty = { exhibitions: { total: 0, published: 0 }, venues: { total: 0, published: 0 }, artists: { total: 0, published: 0 }, works: { total: 0, published: 0 } };
  if (!hasSupabaseAdminEnvironment()) return { data: empty, error: "Supabase環境変数が未設定です。", configured: false };
  try {
    const db = createSupabaseAdminClient();
    const entities = ["exhibitions", "venues", "artists", "works"] as const;
    const pairs = await Promise.all(entities.map(async (entity) => {
      const [total, published] = await Promise.all([
        db.from(entity).select("id", { count: "exact", head: true }),
        db.from(entity).select("id", { count: "exact", head: true }).eq("publication_status", "published"),
      ]);
      if (total.error) throw total.error; if (published.error) throw published.error;
      return [entity, { total: total.count || 0, published: published.count || 0 }] as const;
    }));
    return { data: Object.fromEntries(pairs) as typeof empty, error: null, configured: true };
  } catch (error) { return { data: empty, error: error instanceof Error ? error.message : "Dashboard counts failed", configured: true }; }
}
