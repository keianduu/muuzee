import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { mapArtCommonsItem } from "@/lib/art-commons/mapper";
import type { ArtCommonsItem } from "@/lib/art-commons/types";
import { matchArtistMention, normalizeArtistName, type MatchableArtist } from "@/lib/artist-matching/mention";
import { resolveVenue as resolveCanonicalVenue } from "@/lib/venue-resolution/shared";
import { searchWikidataVenues } from "@/lib/wikidata/client";
import { rankWikidataCandidates } from "@/lib/wikidata/matcher";
import { resolveWikidataArtistNames } from "@/lib/wikidata/artist-discovery";
import { importWikidataVenues } from "@/lib/wikidata/venue-importer";
import { importWikidataArtists } from "@/lib/wikidata/artist-importer";
import { getVenueEligibilityGate } from "@/lib/wikidata/venue-eligibility-ledger";
import type { VenueEligibilityV3Input } from "@/lib/wikidata/venue-eligibility-v3";
import { randomUUID } from "node:crypto";

export const DEFAULT_RESOLUTION_BATCH_SIZE = 10;
export const MAX_RESOLUTION_BATCH_SIZE = 50;
export const DEFAULT_RESOLUTION_RUNTIME_BUDGET_MS = 240_000;
export const MAX_RESOLUTION_ATTEMPTS = 3;
const SAFE_VENUE_CONFIDENCE = 0.85;
const PLAUSIBLE_VENUE_CONFIDENCE = 0.6;

export type ResolutionEntity = "venue" | "artist";
export type ResolutionOutcome = "resolved_existing" | "resolved_new_master" | "eligibility_review" | "ambiguous" | "no_candidate" | "failed" | "skipped";
export type ResolutionItem = {
  entityType: ResolutionEntity; mentionId: string; sourceValue: string; sourceExhibition: string;
  outcome: ResolutionOutcome; candidateCount: number; candidate?: string | null; externalId?: string | null;
  resolvedMasterId?: string | null; matchMethod?: string | null; reason: string; relationCreated?: boolean;
  identityStatus?: "confirmed" | "candidate"; candidateExternalIds?: string[];
};
export type ResolutionResult = {
  dryRun: boolean; runId: string | null; scanned: number; items: ResolutionItem[];
  venue: Record<ResolutionOutcome, number>; artist: Record<ResolutionOutcome, number>;
  tierChanges: { venue: number; artist: number }; durationMs: number;
  continuation: { explicitScope: boolean; remaining: number; hasMore: boolean; runtimeBudgetReached: boolean };
  fatalError?: string | null;
};

export type ResolutionDependencies = {
  searchVenues: typeof searchWikidataVenues;
  resolveArtistNames: typeof resolveWikidataArtistNames;
  importVenues: typeof importWikidataVenues;
  importArtists: typeof importWikidataArtists;
};

const defaultResolutionDependencies: ResolutionDependencies = {
  searchVenues: searchWikidataVenues,
  resolveArtistNames: resolveWikidataArtistNames,
  importVenues: importWikidataVenues,
  importArtists: importWikidataArtists,
};

type ResolutionOverviewRow = Record<string, unknown> & {
  entity_type: ResolutionEntity;
  resolution_status: string;
};

const RESOLUTION_OVERVIEW_STATUSES = ["pending", "resolved", "ambiguous", "no_candidate", "failed"] as const;

export function buildResolutionOverview(rows: ResolutionOverviewRow[]) {
  const counts = Object.fromEntries(RESOLUTION_OVERVIEW_STATUSES.map((status) => [status, rows.filter((row) => row.resolution_status === status).length]));
  const entityCount = (entity: ResolutionEntity, status: string) => rows.filter((row) => row.entity_type === entity && row.resolution_status === status).length;
  return {
    counts: {
      ...counts,
      venuePending: entityCount("venue", "pending"),
      artistPending: entityCount("artist", "pending"),
      venueFailed: entityCount("venue", "failed"),
      artistFailed: entityCount("artist", "failed"),
      venueAmbiguous: entityCount("venue", "ambiguous"),
      artistAmbiguous: entityCount("artist", "ambiguous"),
      venueNoCandidate: entityCount("venue", "no_candidate"),
      artistNoCandidate: entityCount("artist", "no_candidate"),
    },
    items: rows.filter((row) => row.resolution_status === "ambiguous" || row.resolution_status === "no_candidate").slice(0, 100),
  };
}

type Mention = Record<string, unknown> & {
  id: string; exhibition_id: string; source_record_id: string | null; resolution_status: string;
  source_venue_name?: string; source_artist_name?: string; role?: string | null;
  extraction_method?: string | null;
  targeted_import_qid?: string | null; resolution_diagnostics?: unknown; resolution_attempts?: number;
  exhibitions?: { title?: string } | null; source_records?: { raw_payload?: unknown } | null;
};

const emptyCounts = () => ({ resolved_existing: 0, resolved_new_master: 0, eligibility_review: 0, ambiguous: 0, no_candidate: 0, failed: 0, skipped: 0 });
export function clampResolutionBatchSize(value?: number) {
  return Math.max(1, Math.min(MAX_RESOLUTION_BATCH_SIZE, Math.floor(value || DEFAULT_RESOLUTION_BATCH_SIZE)));
}
export function isClearVenueCandidate(candidates: Array<{ confidence: number }>) {
  return Boolean(candidates[0] && candidates[0].confidence >= SAFE_VENUE_CONFIDENCE && (!candidates[1] || candidates[0].confidence - candidates[1].confidence >= 0.15));
}

function isClearVenueCandidateWithFacilityEvidence(
  candidates: Array<{ confidence: number; nameMatchKind?: string }>,
  evidence: NonNullable<VenueEligibilityV3Input["facilityEvidence"]>,
) {
  const first = candidates[0];
  return Boolean(
    first
    && first.confidence >= 0.8
    && first.nameMatchKind === "primary_label_exact"
    && (!candidates[1] || first.confidence - candidates[1].confidence >= 0.15)
    && evidence.identityResult === "confirmed"
    && evidence.relevanceResult === "eligible"
    && evidence.activityResult === "active"
    && evidence.evidenceUrls.length >= 2,
  );
}

function isSinglePlausibleVenueIdentity(candidates: Array<{ confidence: number; nameMatchKind?: string }>) {
  const first = candidates[0];
  return Boolean(
    first
    && first.confidence >= 0.8
    && first.nameMatchKind === "primary_label_exact"
    && (!candidates[1] || first.confidence - candidates[1].confidence >= 0.15),
  );
}

export function normalizeResolutionScope(mentionIds: string[] | undefined) {
  return {
    explicit: mentionIds !== undefined,
    ids: [...new Set((mentionIds || []).filter((value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)))],
  };
}

function updatedCount(data: unknown) {
  if (!Array.isArray(data)) return 0;
  const value = (data[0] as { updated_count?: unknown } | undefined)?.updated_count;
  return typeof value === "number" ? value : Number(value || 0);
}

function resolutionErrorMessage(error: unknown, fallback = "Targeted resolution failed") {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object") {
    const row = error as Record<string, unknown>;
    const message = [row.message, row.details, row.hint].find((value) => typeof value === "string" && value.trim());
    if (typeof message === "string") return message;
  }
  return fallback;
}

async function pendingMentions(db: SupabaseClient, entity: ResolutionEntity, limit: number, mentionIds?: string[], workerId?: string) {
  const table = entity === "venue" ? "exhibition_venue_mentions" : "exhibition_artist_mentions";
  const sourceField = entity === "venue" ? "source_venue_name" : "source_artist_name";
  let query = db.from(table)
    .select(`*,exhibitions(title),source_records(raw_payload)`)
    .eq("is_active", true).in("resolution_status", ["pending", "failed"])
    .order("created_at", { ascending: true }).order("id", { ascending: true }).limit(limit);
  if (mentionIds !== undefined) {
    if (!mentionIds.length) return [];
    query = query.in("id", mentionIds);
  }
  if (workerId) query = query.eq("resolution_claimed_by", workerId);
  const { data, error } = await query;
  if (error) throw error;
  return ((data || []) as Mention[]).filter((row) => Boolean(row[sourceField]));
}

function safeHttpUrls(values: Array<string | null | undefined>) {
  return [...new Set(values.flatMap((value) => {
    if (!value) return [];
    try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) ? [url.toString()] : []; }
    catch { return []; }
  }))];
}

export function venueFacilityEvidence(
  mention: Pick<Mention, "source_venue_name" | "source_records">,
  candidate: { labelJa: string | null; labelEn: string | null; aliases: string[]; officialUrl: string | null },
): NonNullable<VenueEligibilityV3Input["facilityEvidence"]> {
  const raw = mention.source_records?.raw_payload as ArtCommonsItem | undefined;
  const normalized = raw?.id ? mapArtCommonsItem(raw) : null;
  const sourceName = normalizeArtistName(String(mention.source_venue_name || ""));
  const exactIdentity = [candidate.labelJa, candidate.labelEn, ...candidate.aliases]
    .filter((value): value is string => Boolean(value))
    .some((value) => normalizeArtistName(value) === sourceName);
  const evidenceUrls = safeHttpUrls([normalized?.sourceUrl, normalized?.officialUrl, candidate.officialUrl]);
  const today = new Date().toISOString().slice(0, 10);
  const currentExhibition = Boolean(normalized?.occurrence.endDate && normalized.occurrence.endDate >= today);
  return {
    identityResult: exactIdentity ? "confirmed" : "uncertain",
    relevanceResult: currentExhibition ? "eligible" : "uncertain",
    activityResult: currentExhibition && evidenceUrls.length ? "active" : "unknown",
    evidenceUrls,
  };
}

async function updateOutcome(db: SupabaseClient, entity: ResolutionEntity, mention: Mention, item: ResolutionItem, workerId: string) {
  const resolutionStatus = item.outcome === "eligibility_review" ? "ambiguous" : item.outcome;
  const matchStatus = item.outcome === "eligibility_review" ? "ambiguous"
    : item.outcome === "ambiguous" ? (entity === "venue" ? "ambiguous" : "candidate")
      : entity === "venue" ? (item.outcome === "failed" ? "failed" : "unresolved") : "unmatched";
  const { error } = await db.rpc("settle_exhibition_resolution_outcome", {
    p_entity_type: entity, p_mention_id: mention.id, p_worker_id: workerId,
    p_resolution_status: resolutionStatus, p_match_status: matchStatus,
    p_reason: item.reason, p_diagnostics: item,
  });
  if (error) throw error;
}

async function indexedArtistCandidates(db: SupabaseClient, sourceName: string): Promise<MatchableArtist[]> {
  const key = normalizeArtistName(sourceName);
  if (!key) return [];
  const { data: keys, error: keyError } = await db.from("artist_search_keys").select("artist_id").eq("normalized_value", key);
  if (keyError) throw keyError;
  const ids = [...new Set((keys || []).map((row) => row.artist_id as string).filter(Boolean))];
  if (!ids.length) return [];
  const { data, error } = await db.from("artists").select("id,name,name_en,aliases,birth_year").in("id", ids);
  if (error) throw error;
  return (data || []) as MatchableArtist[];
}

async function wikidataVenueMasterId(db: SupabaseClient, qid: string) {
  const { data, error } = await db.from("source_records").select("venue_id,data_sources!inner(key)").eq("external_id", qid).eq("data_sources.key", "wikidata").maybeSingle();
  if (error) throw error;
  return data?.venue_id as string | null;
}
async function wikidataArtistMasterId(db: SupabaseClient, qid: string) {
  const { data, error } = await db.from("source_records").select("artist_id,data_sources!inner(key)").eq("external_id", qid).eq("data_sources.key", "wikidata").maybeSingle();
  if (error) throw error;
  return data?.artist_id as string | null;
}

async function applyVenueRelation(db: SupabaseClient, mention: Mention, venueId: string, method: string, confidence: number, item: ResolutionItem, workerId: string) {
  const raw = mention.source_records?.raw_payload as ArtCommonsItem | undefined;
  const normalized = raw?.id ? mapArtCommonsItem(raw) : null;
  const { data, error } = await db.rpc("settle_exhibition_venue_mention", {
    p_mention_id: mention.id, p_worker_id: workerId, p_venue_id: venueId, p_method: method, p_confidence: confidence,
    p_reason: item.reason, p_diagnostics: item, p_start_date: normalized?.occurrence.startDate || null,
    p_end_date: normalized?.occurrence.endDate || null, p_opening_hours_text: normalized?.occurrence.openingHoursText || null,
    p_closed_days_text: normalized?.occurrence.closedDaysText || null, p_ticket_url: normalized?.occurrence.ticketUrl || null,
  });
  if (error) throw error;
  return data as { status: string; relationCreated: boolean };
}

async function resolveVenue(db: SupabaseClient, mention: Mention, dryRun: boolean, workerId: string, dependencies: ResolutionDependencies): Promise<ResolutionItem> {
  const source = String(mention.source_venue_name);
  const base = { entityType: "venue" as const, mentionId: mention.id, sourceValue: source, sourceExhibition: mention.exhibitions?.title || mention.exhibition_id };
  const priorExternalId = String((mention.resolution_diagnostics as Record<string, unknown> | undefined)?.externalId || "");
  const existing = await resolveCanonicalVenue(db, { sourceName: source, sourceKey: /^Q\d+$/.test(priorExternalId) ? "wikidata" : null, externalId: priorExternalId || null });
  if (existing.status === "ambiguous") return { ...base, outcome: "ambiguous", candidateCount: existing.candidateIds.length, candidate: existing.candidates.map((row) => row.name).join(" / "), matchMethod: existing.matchMethod, reason: existing.reason };
  if (existing.status === "resolved" && existing.venueId) {
    const eligibility = await getVenueEligibilityGate(db, { venueId: existing.venueId, sourceKey: "wikidata", externalId: priorExternalId || source });
    if (eligibility.active && eligibility.decision !== "keep") {
      return { ...base, outcome: "eligibility_review", candidateCount: 1, candidate: existing.candidates[0]?.name || null, externalId: priorExternalId || null, resolvedMasterId: existing.venueId, matchMethod: "venue_eligibility_gate", reason: `Existing Venue is ${eligibility.decision || "unclassified"} under the active eligibility policy; automatic relation is blocked` };
    }
    const item: ResolutionItem = { ...base, outcome: "resolved_existing", candidateCount: 1, candidate: existing.candidates[0]?.name || null, externalId: priorExternalId || null, resolvedMasterId: existing.venueId, matchMethod: existing.matchMethod, reason: existing.reason };
    if (!dryRun) item.relationCreated = (await applyVenueRelation(db, mention, existing.venueId, item.matchMethod!, 1, item, workerId)).relationCreated;
    return item;
  }
  const ranked = rankWikidataCandidates({ name: source }, await dependencies.searchVenues(source, 10));
  const plausible = ranked.filter((candidate) => candidate.confidence >= PLAUSIBLE_VENUE_CONFIDENCE);
  if (!plausible.length) return { ...base, outcome: "no_candidate", candidateCount: 0, matchMethod: "wikidata_targeted_search", reason: "No plausible Wikidata Venue candidate" };
  const selected = plausible[0];
  const evidence = venueFacilityEvidence(mention, selected);
  if (!isClearVenueCandidate(plausible) && !isClearVenueCandidateWithFacilityEvidence(plausible, evidence)) {
    if (isSinglePlausibleVenueIdentity(plausible)) return { ...base, outcome: "eligibility_review", candidateCount: plausible.length, candidate: selected.labelJa || selected.labelEn || selected.id, candidateExternalIds: [selected.id], identityStatus: "candidate", matchMethod: "exhibition_facility_evidence", reason: "One plausible Venue identity was found, but exact facility relevance or current-operation evidence is insufficient" };
    return { ...base, outcome: "ambiguous", candidateCount: plausible.length, candidate: plausible.map((row) => `${row.labelJa || row.labelEn || row.id} (${row.confidence})`).join(" / "), candidateExternalIds: plausible.map((row) => row.id), identityStatus: "candidate", matchMethod: "wikidata_targeted_search", reason: "Wikidata candidates did not meet the single clear candidate safety gate" };
  }
  const priorId = await wikidataVenueMasterId(db, selected.id);
  if (priorId) {
    const eligibility = await getVenueEligibilityGate(db, { venueId: priorId, sourceKey: "wikidata", externalId: selected.id });
    if (eligibility.active && eligibility.decision !== "keep") {
      return { ...base, outcome: "eligibility_review", candidateCount: plausible.length, candidate: selected.labelJa || selected.labelEn || selected.id, externalId: selected.id, resolvedMasterId: priorId, matchMethod: "venue_eligibility_gate", reason: `Existing Venue is ${eligibility.decision || "unclassified"} under the active eligibility policy; automatic relation is blocked` };
    }
  }
  if (!priorId && (evidence.identityResult !== "confirmed" || evidence.relevanceResult !== "eligible" || evidence.activityResult === "unknown")) {
    return { ...base, outcome: "eligibility_review", candidateCount: plausible.length, candidate: selected.labelJa || selected.labelEn || selected.id, candidateExternalIds: [selected.id], identityStatus: "candidate", matchMethod: "exhibition_facility_evidence", reason: "Exhibition source does not establish exact facility identity, art relevance, and current operation strongly enough for automatic Venue creation" };
  }
  const item: ResolutionItem = { ...base, outcome: priorId ? "resolved_existing" : "resolved_new_master", candidateCount: plausible.length, candidate: selected.labelJa || selected.labelEn || selected.id, externalId: selected.id, identityStatus: "confirmed", resolvedMasterId: priorId, matchMethod: "wikidata_targeted_single_clear", reason: `Single clear Wikidata Venue candidate with Exhibition facility evidence (${selected.confidence}): ${selected.reasons.join("; ")}` };
  if (dryRun) return item;
  if (!priorId) {
    const imported = await dependencies.importVenues({ mode: "count", qids: [selected.id], targetedResolution: true, targetedFacilityEvidence: { [selected.id]: evidence }, skipImageDiscovery: true }, db);
    if (imported.errors.length) throw new Error(imported.errors.map((error) => error.message).join("; "));
  }
  const venueId = priorId || await wikidataVenueMasterId(db, selected.id);
  if (!venueId) return { ...item, outcome: "eligibility_review", resolvedMasterId: null, reason: "Targeted importer retained the Venue identity for eligibility or identity review" };
  item.resolvedMasterId = venueId;
  item.relationCreated = (await applyVenueRelation(db, mention, venueId, item.matchMethod!, selected.confidence, item, workerId)).relationCreated;
  return item;
}

async function resolveArtist(db: SupabaseClient, mention: Mention, dryRun: boolean, workerId: string, dependencies: ResolutionDependencies): Promise<ResolutionItem> {
  const source = String(mention.source_artist_name);
  const base = { entityType: "artist" as const, mentionId: mention.id, sourceValue: source, sourceExhibition: mention.exhibitions?.title || mention.exhibition_id };
  if (mention.extraction_method !== "structured_source") {
    return { ...base, outcome: "ambiguous", candidateCount: 0, identityStatus: "candidate", matchMethod: "structured_mention_required", reason: "Artist targeted resolution requires an explicit structured source mention" };
  }
  const priorDiagnostics = mention.resolution_diagnostics as Record<string, unknown> | undefined;
  const priorExternalId = priorDiagnostics?.identityStatus === "confirmed" ? String(priorDiagnostics.externalId || "") : "";
  if (/^Q\d+$/.test(priorExternalId)) {
    const externalArtistId = await wikidataArtistMasterId(db, priorExternalId);
    if (externalArtistId) {
      const item: ResolutionItem = { ...base, outcome: "resolved_existing", candidateCount: 1, externalId: priorExternalId, identityStatus: "confirmed", resolvedMasterId: externalArtistId, matchMethod: "source_external_id", reason: "Previously confirmed Wikidata external ID resolves to one Artist Master" };
      if (!dryRun) { const { data, error } = await db.rpc("settle_exhibition_artist_mention", { p_mention_id: mention.id, p_worker_id: workerId, p_artist_id: externalArtistId, p_method: item.matchMethod, p_reason: item.reason, p_diagnostics: item }); if (error) throw error; item.relationCreated = Boolean((data as { relationCreated?: boolean })?.relationCreated); }
      return item;
    }
  }
  const existing = matchArtistMention(source, await indexedArtistCandidates(db, source));
  if (existing.status === "ambiguous") return { ...base, outcome: "ambiguous", candidateCount: existing.candidates.length, candidate: existing.candidates.map((row) => row.name).join(" / "), matchMethod: "existing_exact", reason: "Multiple exact canonical Artist matches; human selection required" };
  if (existing.status === "matched") {
    const item: ResolutionItem = { ...base, outcome: "resolved_existing", candidateCount: 1, candidate: existing.candidates[0].name, resolvedMasterId: existing.candidates[0].id, matchMethod: "existing_exact", reason: "Single exact canonical Artist name/name_en/alias match" };
    if (!dryRun) { const { data, error } = await db.rpc("settle_exhibition_artist_mention", { p_mention_id: mention.id, p_worker_id: workerId, p_artist_id: existing.candidates[0].id, p_method: item.matchMethod, p_reason: item.reason, p_diagnostics: item }); if (error) throw error; item.relationCreated = Boolean((data as { relationCreated?: boolean })?.relationCreated); }
    return item;
  }
  const [resolution] = await dependencies.resolveArtistNames([source]);
  if (!resolution || resolution.status === "not_found") return { ...base, outcome: "no_candidate", candidateCount: 0, matchMethod: "wikidata_targeted_search", reason: "No exact Wikidata Artist label/alias candidate" };
  if (resolution.status === "ambiguous" || !resolution.qid) return { ...base, outcome: "ambiguous", candidateCount: resolution.candidateQids.length, candidateExternalIds: resolution.candidateQids, identityStatus: "candidate", matchMethod: "wikidata_targeted_search", reason: "Multiple exact Wikidata Artist candidates; human selection required" };
  const priorId = await wikidataArtistMasterId(db, resolution.qid);
  const item: ResolutionItem = { ...base, outcome: priorId ? "resolved_existing" : "resolved_new_master", candidateCount: 1, externalId: resolution.qid, identityStatus: "confirmed", resolvedMasterId: priorId, matchMethod: "wikidata_targeted_exact", reason: "Single exact Wikidata Artist label/alias candidate from an explicit structured Exhibition mention" };
  if (dryRun) return item;
  if (!priorId) { const imported = await dependencies.importArtists({ mode: "count", qids: [resolution.qid], skipImageDiscovery: true }, db); if (imported.errors.length) throw new Error(imported.errors.map((error) => error.message).join("; ")); }
  const artistId = priorId || await wikidataArtistMasterId(db, resolution.qid);
  if (!artistId) return { ...item, outcome: "ambiguous", resolvedMasterId: null, reason: "Targeted importer retained the Wikidata identity as a candidate instead of applying it" };
  item.resolvedMasterId = artistId;
  const { data, error } = await db.rpc("settle_exhibition_artist_mention", { p_mention_id: mention.id, p_worker_id: workerId, p_artist_id: artistId, p_method: item.matchMethod, p_reason: item.reason, p_diagnostics: item });
  if (error) throw error;
  item.relationCreated = Boolean((data as { relationCreated?: boolean })?.relationCreated);
  return item;
}

export async function getResolutionOverview(db: SupabaseClient = createSupabaseAdminClient()) {
  const entities = ["venue", "artist"] as const;
  const statusCounts = await Promise.all(entities.flatMap((entity) => RESOLUTION_OVERVIEW_STATUSES.map(async (status) => {
    const table = entity === "venue" ? "exhibition_venue_mentions" : "exhibition_artist_mentions";
    const { count, error } = await db.from(table).select("id", { count: "exact", head: true }).eq("is_active", true).eq("resolution_status", status);
    if (error) throw error;
    return { entity, status, count: count || 0 };
  })));
  const [venueItems, artistItems] = await Promise.all([
    db.from("exhibition_venue_mentions").select("id,resolution_status,source_venue_name,match_method,match_reason,resolution_diagnostics,matched_venue_id,exhibitions(title)").eq("is_active", true).in("resolution_status", ["ambiguous", "no_candidate"]).order("updated_at", { ascending: false }).limit(100),
    db.from("exhibition_artist_mentions").select("id,resolution_status,source_artist_name,match_method:extraction_method,match_reason,resolution_diagnostics,matched_artist_id,exhibitions(title)").eq("is_active", true).in("resolution_status", ["ambiguous", "no_candidate"]).order("updated_at", { ascending: false }).limit(100),
  ]);
  if (venueItems.error) throw venueItems.error;
  if (artistItems.error) throw artistItems.error;
  const count = (entity: ResolutionEntity, status: typeof RESOLUTION_OVERVIEW_STATUSES[number]) => statusCounts.find((row) => row.entity === entity && row.status === status)?.count || 0;
  const items = [
    ...(venueItems.data || []).map((row) => ({ ...row, entity_type: "venue" as const, source_value: row.source_venue_name, resolved_master_id: row.matched_venue_id })),
    ...(artistItems.data || []).map((row) => ({ ...row, entity_type: "artist" as const, source_value: row.source_artist_name, resolved_master_id: row.matched_artist_id })),
  ].slice(0, 100);
  return {
    counts: {
      pending: count("venue", "pending") + count("artist", "pending"), resolved: count("venue", "resolved") + count("artist", "resolved"),
      ambiguous: count("venue", "ambiguous") + count("artist", "ambiguous"), no_candidate: count("venue", "no_candidate") + count("artist", "no_candidate"),
      failed: count("venue", "failed") + count("artist", "failed"),
      venuePending: count("venue", "pending"), artistPending: count("artist", "pending"), venueFailed: count("venue", "failed"), artistFailed: count("artist", "failed"),
      venueAmbiguous: count("venue", "ambiguous"), artistAmbiguous: count("artist", "ambiguous"), venueNoCandidate: count("venue", "no_candidate"), artistNoCandidate: count("artist", "no_candidate"),
    },
    items,
  };
}

async function remainingMentions(db: SupabaseClient, entityType: ResolutionEntity | "all", mentionIds: string[] | undefined) {
  const entities: ResolutionEntity[] = entityType === "all" ? ["venue", "artist"] : [entityType];
  let total = 0;
  for (const entity of entities) {
    const table = entity === "venue" ? "exhibition_venue_mentions" : "exhibition_artist_mentions";
    if (mentionIds !== undefined && !mentionIds.length) continue;
    let query = db.from(table).select("id", { count: "exact", head: true }).eq("is_active", true).in("resolution_status", ["pending", "failed"]).lt("resolution_attempts", MAX_RESOLUTION_ATTEMPTS);
    if (mentionIds !== undefined) query = query.in("id", mentionIds);
    const { count, error } = await query;
    if (error) throw error;
    total += count || 0;
  }
  return total;
}

export async function runTargetedMasterResolution(options: { dryRun?: boolean; batchSize?: number; entityType?: ResolutionEntity | "all"; mentionIds?: string[]; runtimeBudgetMs?: number; now?: () => number } = {}, db: SupabaseClient = createSupabaseAdminClient(), dependencies: ResolutionDependencies = defaultResolutionDependencies): Promise<ResolutionResult> {
  const now = options.now || Date.now;
  const startedAt = now();
  const dryRun = options.dryRun !== false; const limit = clampResolutionBatchSize(options.batchSize); const entityType = options.entityType || "all";
  const scope = normalizeResolutionScope(options.mentionIds);
  const mentionIds = scope.explicit ? scope.ids : undefined;
  const runtimeBudgetMs = Math.max(1_000, Math.min(DEFAULT_RESOLUTION_RUNTIME_BUDGET_MS, Math.floor(options.runtimeBudgetMs || DEFAULT_RESOLUTION_RUNTIME_BUDGET_MS)));
  const workerId = randomUUID();
  const result: ResolutionResult = { dryRun, runId: null, scanned: 0, items: [], venue: emptyCounts(), artist: emptyCounts(), tierChanges: { venue: 0, artist: 0 }, durationMs: 0, continuation: { explicitScope: scope.explicit, remaining: 0, hasMore: false, runtimeBudgetReached: false }, fatalError: null };
  let runId: string | null = null;
  try {
    if (scope.explicit && scope.ids.length === 0) return result;
    if (!dryRun) {
      const { data: source, error: sourceError } = await db.from("data_sources").select("id").eq("key", "art_commons_jpsearch").single();
      if (sourceError) throw sourceError;
      const { data, error } = await db.from("import_runs").insert({ data_source_id: source?.id, operation_type: "targeted_master_resolution", status: "running", requested_count: limit, metrics: { entityType, batchSize: limit, scopedMentionCount: mentionIds?.length ?? null, explicitScope: scope.explicit } }).select("id").single();
      if (error) throw error; runId = data.id as string; result.runId = runId;
      const claim = await db.rpc("claim_exhibition_resolution_mentions", { p_worker_id: workerId, p_limit: limit, p_entity_type: entityType, p_mention_ids: mentionIds ?? null, p_lease_seconds: 300 });
      if (claim.error) throw claim.error;
    }
    const venueRows = entityType === "artist" ? [] : await pendingMentions(db, "venue", limit, mentionIds, dryRun ? undefined : workerId);
    const artistRows = entityType === "venue" ? [] : await pendingMentions(db, "artist", Math.max(0, limit - venueRows.length), mentionIds, dryRun ? undefined : workerId);
    for (const [entity, rows] of [["venue", venueRows], ["artist", artistRows]] as const) for (const mention of rows) {
      if (now() - startedAt >= runtimeBudgetMs) { result.continuation.runtimeBudgetReached = true; break; }
      let item: ResolutionItem;
      try { item = entity === "venue" ? await resolveVenue(db, mention, dryRun, workerId, dependencies) : await resolveArtist(db, mention, dryRun, workerId, dependencies); }
      catch (error) { item = { entityType: entity, mentionId: mention.id, sourceValue: String(entity === "venue" ? mention.source_venue_name : mention.source_artist_name), sourceExhibition: mention.exhibitions?.title || mention.exhibition_id, outcome: "failed", candidateCount: 0, reason: resolutionErrorMessage(error) }; }
      result.items.push(item); result[entity][item.outcome] += 1;
      if (!dryRun && ["eligibility_review", "ambiguous", "no_candidate", "failed"].includes(item.outcome)) await updateOutcome(db, entity, mention, item, workerId);
    }
    result.scanned = result.items.length;
    const resolved = result.venue.resolved_existing + result.venue.resolved_new_master + result.artist.resolved_existing + result.artist.resolved_new_master;
    if (!dryRun && resolved) {
      const venueRefresh = await db.rpc("refresh_venue_priority_tiers", { p_as_of: new Date().toISOString().slice(0, 10) });
      const artistRefresh = await db.rpc("refresh_artist_priority_tiers", { p_as_of: new Date().toISOString().slice(0, 10) });
      if (venueRefresh.error) throw venueRefresh.error;
      if (artistRefresh.error) throw artistRefresh.error;
      result.tierChanges.venue = updatedCount(venueRefresh.data);
      result.tierChanges.artist = updatedCount(artistRefresh.data);
    }
  } catch (error) {
    result.fatalError = resolutionErrorMessage(error);
  } finally {
    if (!dryRun && runId) {
      const release = await db.rpc("release_exhibition_resolution_claims", { p_worker_id: workerId });
      if (release.error && !result.fatalError) result.fatalError = release.error.message;
    }
    try {
      result.continuation.remaining = await remainingMentions(db, entityType, mentionIds);
      result.continuation.hasMore = result.continuation.remaining > 0;
    } catch (error) {
      if (!result.fatalError) result.fatalError = resolutionErrorMessage(error, "Resolution continuation count failed");
    }
    result.durationMs = now() - startedAt;
    if (!dryRun && runId) {
      const failed = result.venue.failed + result.artist.failed + (result.fatalError ? 1 : 0);
      const resolved = result.venue.resolved_existing + result.venue.resolved_new_master + result.artist.resolved_existing + result.artist.resolved_new_master;
      const status = result.fatalError ? (result.scanned ? "partial" : "failed") : result.continuation.hasMore || failed ? "partial" : "completed";
      const { error } = await db.from("import_runs").update({ status, fetched_count: result.scanned, created_count: result.venue.resolved_new_master + result.artist.resolved_new_master, updated_count: resolved, skipped_count: result.venue.skipped + result.artist.skipped, error_count: failed, errors: result.fatalError ? [{ message: result.fatalError }] : null, metrics: result, finished_at: new Date().toISOString() }).eq("id", runId);
      if (error && !result.fatalError) result.fatalError = error.message;
    }
  }
  return result;
}
