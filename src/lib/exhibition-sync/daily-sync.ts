import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getArtCommonsItem, getJapanSearchRequestDelayMs, scrollArtCommons } from "@/lib/art-commons/client";
import { checksumPayload, hasMinimumImportFields, matchesImportDateRange, syncSourceImageCandidates } from "@/lib/art-commons/importer";
import { mapArtCommonsItem } from "@/lib/art-commons/mapper";
import type { ArtCommonsItem, NormalizedArtCommonsItem } from "@/lib/art-commons/types";
import { importedSlug } from "@/lib/admin/slug";
import { extractStructuredArtistMentions, matchArtistMention, normalizeArtistName, type MatchableArtist } from "@/lib/artist-matching/mention";
import { dailySyncWindow, deriveEventStatus, mayApplySourceField, tokyoDate } from "./policy";
import { resolveVenue, resolveVenues, venueResolutionKey, type VenueResolution } from "@/lib/venue-resolution/shared";
import { normalizeVenueIdentity } from "@/lib/venue-canonicalization/matcher";
import { autoSetPreferredMasterCandidatePrimary } from "@/lib/admin/master-primary-image";

const DATA_SOURCE_KEY = "art_commons_jpsearch";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type ExistingSource = { id: string; exhibition_id: string | null; checksum: string | null; last_changed_at?: string | null };
type Scanned = { raw: ArtCommonsItem; normalized: NormalizedArtCommonsItem; checksum: string; existing: ExistingSource | null; classification: "new" | "changed" | "unchanged" };
type TierSnapshot = Map<string, string | null>;

const MAX_EXPLICIT_EXTERNAL_IDS = 30;

export type DailySyncOptions = { dryRun?: boolean; keyword?: string; dateFrom?: string; dateTo?: string; sampleLimit?: number; backfillExisting?: boolean; externalIds?: string[] };
export type DailySyncResult = {
  dryRun: boolean; runId: string | null; dateFrom: string; dateTo: string; sourceHitCount: number; scanned: number; discovered: number; externalIds: string[]; durationMs: number;
  newExhibitions: number; changedExhibitions: number; unchangedExhibitions: number; ended: number; stale: number; errors: Array<{ externalId?: string; message: string; stage?: string; code?: string }>;
  venueResolved: number; venueUnresolved: number; venueAmbiguous: number; venueTargetedHandoffs: number; newVenues: number;
  artistMentions: number; artistResolved: number; artistUnresolved: number; artistAmbiguous: number; artistTargetedHandoffs: number; newArtists: number;
  occurrenceCreated: number; artistRelationsCreated: number; relationDuplicates: number; backfilled: number; venueTierChanges: number; artistTierChanges: number;
  resolutionMentionIds: { venue: string[]; artist: string[] };
};

type RecordApplyStage = "source_record" | "source_images" | "exhibition" | "provenance" | "source_link" | "primary_image" | "relations";

function safeDatabaseCode(caught: unknown) {
  const candidate = caught && typeof caught === "object" && "code" in caught ? String((caught as { code?: unknown }).code || "") : "";
  return /^[A-Z0-9]{5}$/.test(candidate) ? candidate : undefined;
}

export function safeRecordApplyFailure(stage: RecordApplyStage, caught: unknown) {
  const code = safeDatabaseCode(caught);
  return { message: "Record apply failed safely", stage, ...(code ? { code } : {}) };
}

export function normalizeExplicitDailySyncScope(externalIds: unknown): string[] | undefined {
  if (externalIds == null) return undefined;
  if (!Array.isArray(externalIds)) throw new Error("Explicit Exhibition scope must be an array");
  const normalized = [...new Set(externalIds.map((value) => typeof value === "string" ? value.trim() : ""))];
  if (!normalized.length || normalized.some((value) => !value)) throw new Error("Explicit Exhibition scope contains an invalid external ID");
  if (normalized.length > MAX_EXPLICIT_EXTERNAL_IDS) throw new Error(`Explicit Exhibition scope exceeds ${MAX_EXPLICIT_EXTERNAL_IDS} records`);
  return normalized;
}

function normalizeDailySyncSampleLimit(sampleLimit: number | undefined) {
  return typeof sampleLimit === "number" && Number.isFinite(sampleLimit)
    ? Math.max(1, Math.min(500, Math.floor(sampleLimit)))
    : 20;
}

async function dataSourceId(db: SupabaseClient) {
  const { data, error } = await db.from("data_sources").select("id").eq("key", DATA_SOURCE_KEY).single();
  if (error || !data) throw error || new Error("Art Commons data source is unavailable");
  return data.id as string;
}

async function loadArtists(db: SupabaseClient): Promise<MatchableArtist[]> {
  const rows: MatchableArtist[] = [];
  for (let from = 0;; from += 1000) { const { data, error } = await db.from("artists").select("id,name,name_en,aliases,birth_year").order("id").range(from, from + 999); if (error) throw error; rows.push(...((data || []) as MatchableArtist[])); if ((data || []).length < 1000) break; }
  return rows;
}

async function tierSnapshot(db: SupabaseClient, table: "venues" | "artists"): Promise<TierSnapshot> {
  const snapshot: TierSnapshot = new Map();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select("id,effective_priority_tier").order("id").range(from, from + 999);
    if (error) throw error;
    for (const row of data || []) snapshot.set(row.id as string, row.effective_priority_tier as string | null);
    if ((data || []).length < 1000) break;
  }
  return snapshot;
}

function countTierChanges(before: TierSnapshot, after: TierSnapshot) {
  let changed = 0;
  for (const [id, tier] of after) if (before.get(id) !== tier) changed += 1;
  return changed;
}

export async function refreshDailySyncPriorityTiers(db: SupabaseClient, today: string, result: DailySyncResult) {
  const eligibilityState = await db.rpc("venue_eligibility_isolation_active");
  if (eligibilityState.error) {
    const code = safeDatabaseCode(eligibilityState.error);
    result.errors.push({ message: "Venue eligibility state check failed safely", stage: "venue_eligibility_state", ...(code ? { code } : {}) });
  } else if (eligibilityState.data !== true) {
    const venueRefresh = await db.rpc("refresh_venue_priority_tiers", { p_as_of: today });
    if (venueRefresh.error) {
      const code = safeDatabaseCode(venueRefresh.error);
      result.errors.push({ message: "Venue priority refresh failed safely", stage: "venue_priority_refresh", ...(code ? { code } : {}) });
    }
  }

  const artistRefresh = await db.rpc("refresh_artist_priority_tiers", { p_as_of: today });
  if (artistRefresh.error) {
    const code = safeDatabaseCode(artistRefresh.error);
    result.errors.push({ message: "Artist priority refresh failed safely", stage: "artist_priority_refresh", ...(code ? { code } : {}) });
  }
}

async function scan(options: DailySyncOptions, db: SupabaseClient, sourceId: string) {
  const defaults = dailySyncWindow();
  const dateFrom = options.dateFrom || defaults.dateFrom;
  const dateTo = options.dateTo || defaults.dateTo;
  const explicitIds = normalizeExplicitDailySyncScope(options.externalIds);
  const max = normalizeDailySyncSampleLimit(options.sampleLimit);
  const recordsById = new Map<string, ArtCommonsItem>();
  let sourceHitCount = 0;
  let scanned = 0;
  if (explicitIds) {
    for (let index = 0; index < explicitIds.length; index += 1) {
      if (index) await wait(getJapanSearchRequestDelayMs());
      const raw = await getArtCommonsItem(explicitIds[index]);
      if (raw.id !== explicitIds[index]) throw new Error(`Explicit Exhibition scope identity mismatch: ${explicitIds[index]}`);
      if (!hasMinimumImportFields(raw) || !matchesImportDateRange(raw, dateFrom, dateTo)) {
        throw new Error(`Explicit Exhibition scope record is outside the approved date/field boundary: ${raw.id}`);
      }
      recordsById.set(raw.id, raw);
    }
    sourceHitCount = explicitIds.length;
    scanned = explicitIds.length;
  } else {
    const summaries: ArtCommonsItem[] = [];
    outer: for await (const page of scrollArtCommons({ keyword: options.keyword || "", yearFrom: Number(dateFrom.slice(0, 4)), yearTo: Number(dateTo.slice(0, 4)) })) {
      sourceHitCount = page.hit;
      for (const item of page.list) {
        scanned += 1;
        if (hasMinimumImportFields(item) && matchesImportDateRange(item, dateFrom, dateTo)) summaries.push(item);
        if (summaries.length >= max) break outer;
      }
      if (page.scrollId) await wait(getJapanSearchRequestDelayMs());
    }
    for (let index = 0; index < summaries.length; index += 1) {
      if (index) await wait(getJapanSearchRequestDelayMs());
      const raw = await getArtCommonsItem(summaries[index].id);
      recordsById.set(raw.id, raw);
    }
  }
  const raws = explicitIds ? explicitIds.map((id) => recordsById.get(id)!) : [...recordsById.values()];
  const ids = raws.map((item) => item.id);
  const { data: existingRows, error } = ids.length ? await db.from("source_records").select("id,external_id,exhibition_id,checksum,last_changed_at").eq("data_source_id", sourceId).in("external_id", ids) : { data: [], error: null };
  if (error) throw error;
  const existing = new Map((existingRows || []).map((row) => [String(row.external_id || ""), row as ExistingSource]));
  // external_id is not selected by old generated clients in some environments;
  // fetch individually when the bulk row cannot be keyed safely.
  const records: Scanned[] = [];
  for (const raw of raws) {
    const checksum = checksumPayload(raw);
    let prior = existing.get(raw.id) || null;
    if (!prior) {
      const { data, error: priorError } = await db.from("source_records").select("id,exhibition_id,checksum,last_changed_at").eq("data_source_id", sourceId).eq("external_id", raw.id).maybeSingle();
      if (priorError) throw priorError;
      prior = data as ExistingSource | null;
    }
    records.push({ raw, normalized: mapArtCommonsItem(raw), checksum, existing: prior, classification: !prior?.exhibition_id ? "new" : prior.checksum === checksum ? "unchanged" : "changed" });
  }
  return { dateFrom, dateTo, sourceHitCount, scanned, records };
}

async function writeProvenance(db: SupabaseClient, exhibitionId: string, sourceRecordId: string, sourceUrl: string | null, fields: Record<string, unknown>) {
  const { data: current, error } = await db.from("exhibition_field_sources").select("id,field_name,source,source_record_id").eq("exhibition_id", exhibitionId).eq("is_current", true);
  if (error) throw error;
  const byField = new Map((current || []).map((row) => [row.field_name as string, row]));
  const applicable: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(fields)) {
    const prior = byField.get(field);
    if (!mayApplySourceField(prior?.source as string | undefined) || value == null) continue;
    applicable[field] = value;
    if (prior?.id) {
      if (prior.source === "art_commons" && prior.source_record_id === sourceRecordId) {
        const { error: updateError } = await db.from("exhibition_field_sources").update({ value_snapshot: value, source_url: sourceUrl, updated_at: new Date().toISOString() }).eq("id", prior.id);
        if (updateError) throw updateError;
        continue;
      }
      const { error: clearError } = await db.from("exhibition_field_sources").update({ is_current: false }).eq("id", prior.id);
      if (clearError) throw clearError;
    }
    const { error: insertError } = await db.from("exhibition_field_sources").insert({ exhibition_id: exhibitionId, field_name: field, source: "art_commons", source_url: sourceUrl, source_record_id: sourceRecordId, value_snapshot: value, review_status: "unreviewed", is_current: true });
    if (insertError) throw insertError;
  }
  return applicable;
}

async function resolveRelations(db: SupabaseClient, exhibitionId: string, sourceRecordId: string, item: NormalizedArtCommonsItem, raw: ArtCommonsItem, artists: MatchableArtist[], result: DailySyncResult, dryRun: boolean, preResolvedVenue?: VenueResolution) {
  const now = new Date().toISOString();
  const { data: occurrence, error: occurrenceError } = await db.from("exhibition_occurrences").select("id,venue_id").eq("exhibition_id", exhibitionId).limit(1).maybeSingle();
  if (occurrenceError) throw occurrenceError;
  const venueMatch = occurrence?.venue_id
    ? await resolveVenue(db, { sourceName: item.venue.name, existingVenueId: occurrence.venue_id })
    : preResolvedVenue || await resolveVenue(db, { sourceName: item.venue.name });
  if (venueMatch.status === "resolved") result.venueResolved += 1;
  else if (venueMatch.status === "ambiguous") { result.venueAmbiguous += 1; result.venueTargetedHandoffs += 1; }
  else { result.venueUnresolved += 1; result.venueTargetedHandoffs += 1; }

  if (!dryRun) {
    const matchedVenueId = venueMatch.venueId;
    // Keep the existing mention-ledger identity stable; canonical matching uses
    // the newer conservative key inside Shared Venue Resolver.
    const normalizedVenueName = normalizeVenueIdentity(item.venue.name);
    const { data: priorMention } = await db.from("exhibition_venue_mentions").select("resolution_status").eq("exhibition_id", exhibitionId).eq("normalized_name", normalizedVenueName).maybeSingle();
    const unresolvedStatus = priorMention && ["ambiguous", "no_candidate", "failed"].includes(priorMention.resolution_status) ? priorMention.resolution_status : "pending";
    const { data: storedMention, error } = await db.from("exhibition_venue_mentions").upsert({ exhibition_id: exhibitionId, source_record_id: sourceRecordId, source_venue_name: item.venue.name, normalized_name: normalizedVenueName, matched_venue_id: matchedVenueId, candidate_venue_ids: venueMatch.candidateIds, match_method: venueMatch.matchMethod, match_confidence: venueMatch.status === "resolved" ? 1 : null, match_status: venueMatch.status, resolution_status: venueMatch.status === "resolved" ? "resolved" : venueMatch.status === "ambiguous" ? "ambiguous" : unresolvedStatus, match_reason: venueMatch.reason, is_active: true, last_seen_at: now }, { onConflict: "exhibition_id,normalized_name" }).select("id,resolution_status").single();
    if (error) throw error;
    if (storedMention && ["pending", "failed"].includes(storedMention.resolution_status)) result.resolutionMentionIds.venue.push(storedMention.id as string);
    if (matchedVenueId) {
      const values = { source_record_id: sourceRecordId, source_venue_name: item.venue.name, start_date: item.occurrence.startDate, end_date: item.occurrence.endDate, opening_hours_text: item.occurrence.openingHoursText, closed_days_text: item.occurrence.closedDaysText, ticket_url: item.occurrence.ticketUrl, match_method: venueMatch.matchMethod, match_confidence: 1, relation_status: "active", last_seen_at: now };
      if (occurrence) {
        const { error: updateError } = await db.from("exhibition_occurrences").update(values).eq("id", occurrence.id);
        if (updateError) throw updateError;
      } else {
        const { error: insertError } = await db.from("exhibition_occurrences").insert({ ...values, exhibition_id: exhibitionId, venue_id: matchedVenueId });
        if (insertError) throw insertError;
        result.occurrenceCreated += 1;
      }
    }
  }

  const structured = extractStructuredArtistMentions(raw);
  const mentions = structured;
  result.artistMentions += mentions.length;
  for (const mention of mentions) {
    const match = matchArtistMention(mention.name, artists);
    if (match.status === "matched") result.artistResolved += 1;
    else if (match.status === "ambiguous") { result.artistAmbiguous += 1; result.artistTargetedHandoffs += 1; }
    else { result.artistUnresolved += 1; result.artistTargetedHandoffs += 1; }
    if (dryRun) continue;
    const matched = match.status === "matched" ? match.candidates[0] : null;
    const normalizedName = normalizeArtistName(mention.name);
    const { data: priorMention } = await db.from("exhibition_artist_mentions").select("resolution_status").eq("exhibition_id", exhibitionId).eq("normalized_name", normalizedName).maybeSingle();
    const unresolvedStatus = priorMention && ["ambiguous", "no_candidate"].includes(priorMention.resolution_status) ? priorMention.resolution_status : "pending";
    const { data: storedMention, error: mentionError } = await db.from("exhibition_artist_mentions").upsert({ exhibition_id: exhibitionId, source_record_id: sourceRecordId, source_artist_name: mention.name, normalized_name: normalizedName, role: mention.role, extraction_method: mention.method, match_status: matched ? "matched" : match.status === "ambiguous" ? "candidate" : "unmatched", resolution_status: matched ? "resolved" : match.status === "ambiguous" ? "ambiguous" : unresolvedStatus, matched_artist_id: matched?.id || null, candidate_artist_ids: match.candidates.map((candidate) => candidate.id), match_reason: matched ? "Exact canonical name/name_en/alias" : match.status === "ambiguous" ? "Multiple exact canonical candidates" : "No exact canonical candidate; targeted import pending", is_active: true, last_seen_at: now }, { onConflict: "exhibition_id,normalized_name" }).select("id,resolution_status").single();
    if (mentionError) throw mentionError;
    if (storedMention && ["pending", "failed"].includes(storedMention.resolution_status)) result.resolutionMentionIds.artist.push(storedMention.id as string);
    if (!matched) continue;
    const { data: prior, error: priorError } = await db.from("exhibition_artists").select("id").eq("exhibition_id", exhibitionId).eq("artist_id", matched.id).maybeSingle();
    if (priorError) throw priorError;
    if (prior) {
      result.relationDuplicates += 0;
      const { error: updateError } = await db.from("exhibition_artists").update({ source_record_id: sourceRecordId, source_artist_name: mention.name, role: mention.role, relation_status: "active", last_seen_at: now }).eq("id", prior.id);
      if (updateError) throw updateError;
    } else {
      const { error: insertError } = await db.from("exhibition_artists").insert({ exhibition_id: exhibitionId, artist_id: matched.id, source_record_id: sourceRecordId, source_artist_name: mention.name, role: mention.role, match_status: "matched", relation_status: "active", last_seen_at: now });
      if (insertError) throw insertError;
      result.artistRelationsCreated += 1;
    }
  }
}

async function applyRecord(db: SupabaseClient, sourceId: string, scanned: Scanned, artists: MatchableArtist[], result: DailySyncResult, preResolvedVenue?: VenueResolution) {
  let stage: RecordApplyStage = "source_record";
  try {
  const now = new Date().toISOString();
  const sourceUrl = scanned.normalized.sourceUrl;
  const values = { data_source_id: sourceId, external_id: scanned.raw.id, source_url: sourceUrl, raw_payload: scanned.raw, checksum: scanned.checksum, source_updated_at: scanned.normalized.sourceUpdatedAt, fetched_at: now, last_seen_at: now, last_changed_at: scanned.classification === "unchanged" ? scanned.existing?.last_changed_at || now : now };
  const { data: stored, error: storeError } = await db.from("source_records").upsert(values, { onConflict: "data_source_id,external_id" }).select("id,exhibition_id").single();
  if (storeError || !stored) throw storeError || new Error("Source record could not be stored");
  stage = "source_images";
  await syncSourceImageCandidates(db, stored.id as string, scanned.raw);
  stage = "exhibition";
  let exhibitionId = (stored.exhibition_id || scanned.existing?.exhibition_id) as string | null;
  if (!exhibitionId) {
    const slug = importedSlug(scanned.normalized.title, scanned.normalized.externalId);
    const { data: existingBySlug, error: lookupError } = await db.from("exhibitions").select("id").eq("slug", slug).maybeSingle();
    if (lookupError) throw lookupError;
    if (existingBySlug) exhibitionId = existingBySlug.id as string;
    else {
      const { data, error } = await db.from("exhibitions").insert({ slug, title: scanned.normalized.title, title_en: scanned.normalized.titleEn, description: scanned.normalized.description, exhibition_type: scanned.normalized.exhibitionType, official_url: scanned.normalized.officialUrl, publication_status: "draft" }).select("id").single();
      if (error || !data) throw error || new Error("Exhibition could not be created");
      exhibitionId = data.id as string;
    }
  } else if (scanned.classification === "changed") {
    stage = "provenance";
    const applicable = await writeProvenance(db, exhibitionId, stored.id as string, sourceUrl, { title: scanned.normalized.title, title_en: scanned.normalized.titleEn, description: scanned.normalized.description, exhibition_type: scanned.normalized.exhibitionType, official_url: scanned.normalized.officialUrl });
    if (Object.keys(applicable).length) {
      const { error } = await db.from("exhibitions").update(applicable).eq("id", exhibitionId);
      if (error) throw error;
    }
  }
  stage = "provenance";
  if (scanned.classification === "new") await writeProvenance(db, exhibitionId, stored.id as string, sourceUrl, { title: scanned.normalized.title, title_en: scanned.normalized.titleEn, description: scanned.normalized.description, exhibition_type: scanned.normalized.exhibitionType, official_url: scanned.normalized.officialUrl });
  stage = "source_link";
  const { error: linkError } = await db.from("source_records").update({ exhibition_id: exhibitionId }).eq("id", stored.id);
  if (linkError) throw linkError;
  stage = "primary_image";
  await autoSetPreferredMasterCandidatePrimary("exhibitions", exhibitionId, db);
  stage = "relations";
  await resolveRelations(db, exhibitionId, stored.id as string, scanned.normalized, scanned.raw, artists, result, false, preResolvedVenue);
  } catch (caught) {
    throw safeRecordApplyFailure(stage, caught);
  }
}

export async function runExhibitionDailySync(options: DailySyncOptions = {}, db: SupabaseClient = createSupabaseAdminClient()): Promise<DailySyncResult> {
  const startedAt = Date.now();
  const explicitIds = normalizeExplicitDailySyncScope(options.externalIds);
  const sampleLimit = normalizeDailySyncSampleLimit(options.sampleLimit);
  if (explicitIds && explicitIds.length > sampleLimit) throw new Error("Explicit Exhibition scope exceeds sample limit");
  if (explicitIds && options.backfillExisting) throw new Error("Explicit Exhibition scope cannot be combined with existing-record backfill");
  const sourceId = await dataSourceId(db);
  const scanned = await scan({ ...options, sampleLimit, externalIds: explicitIds }, db, sourceId);
  const result: DailySyncResult = { dryRun: Boolean(options.dryRun), runId: null, dateFrom: scanned.dateFrom, dateTo: scanned.dateTo, sourceHitCount: scanned.sourceHitCount, scanned: scanned.scanned, discovered: scanned.records.length, externalIds: scanned.records.map((record) => record.raw.id), durationMs: 0, newExhibitions: 0, changedExhibitions: 0, unchangedExhibitions: 0, ended: 0, stale: 0, errors: [], venueResolved: 0, venueUnresolved: 0, venueAmbiguous: 0, venueTargetedHandoffs: 0, newVenues: 0, artistMentions: 0, artistResolved: 0, artistUnresolved: 0, artistAmbiguous: 0, artistTargetedHandoffs: 0, newArtists: 0, occurrenceCreated: 0, artistRelationsCreated: 0, relationDuplicates: 0, backfilled: 0, venueTierChanges: 0, artistTierChanges: 0, resolutionMentionIds: { venue: [], artist: [] } };
  for (const record of scanned.records) {
    if (record.classification === "new") result.newExhibitions += 1;
    else if (record.classification === "changed") result.changedExhibitions += 1;
    else result.unchangedExhibitions += 1;
    if (deriveEventStatus(record.normalized.occurrence.startDate, record.normalized.occurrence.endDate, tokyoDate()) === "ended") result.ended += 1;
  }
  const venueInputs = scanned.records.map((record) => ({ sourceName: record.normalized.venue.name }));
  const venueResolutions = await resolveVenues(db, venueInputs);
  const artists = await loadArtists(db);
  if (options.dryRun) {
    for (const record of scanned.records) {
      const exhibitionId = record.existing?.exhibition_id;
      if (!exhibitionId) {
        const match = venueResolutions.get(venueResolutionKey({ sourceName: record.normalized.venue.name }))!;
        if (match.status === "resolved") { result.venueResolved += 1; result.venueTierChanges += 1; } else if (match.status === "ambiguous") { result.venueAmbiguous += 1; result.venueTargetedHandoffs += 1; } else { result.venueUnresolved += 1; result.venueTargetedHandoffs += 1; }
        const mentions = extractStructuredArtistMentions(record.raw);
        result.artistMentions += mentions.length;
        for (const mention of mentions) { const matchArtist = matchArtistMention(mention.name, artists); if (matchArtist.status === "matched") { result.artistResolved += 1; result.artistTierChanges += 1; } else if (matchArtist.status === "ambiguous") { result.artistAmbiguous += 1; result.artistTargetedHandoffs += 1; } else { result.artistUnresolved += 1; result.artistTargetedHandoffs += 1; } }
      } else await resolveRelations(db, exhibitionId, record.existing!.id, record.normalized, record.raw, artists, result, true, venueResolutions.get(venueResolutionKey({ sourceName: record.normalized.venue.name })));
    }
    result.durationMs = Date.now() - startedAt;
    return result;
  }
  const { data: run, error: runError } = await db.from("import_runs").insert({ data_source_id: sourceId, operation_type: "exhibition_daily_sync", status: "running", requested_count: scanned.records.length, date_from: scanned.dateFrom, date_to: scanned.dateTo, include_past: false }).select("id").single();
  if (runError || !run) throw runError || new Error("Daily Sync run could not be created");
  result.runId = run.id as string;
  const venueBefore = await tierSnapshot(db, "venues");
  const artistBefore = await tierSnapshot(db, "artists");
  for (const record of scanned.records) {
    try { await applyRecord(db, sourceId, record, artists, result, venueResolutions.get(venueResolutionKey({ sourceName: record.normalized.venue.name }))); }
    catch (caught) {
      const failure = caught && typeof caught === "object" && "stage" in caught
        ? caught as ReturnType<typeof safeRecordApplyFailure>
        : safeRecordApplyFailure("relations", caught);
      result.errors.push({ externalId: record.raw.id, ...failure });
    }
  }
  if (options.backfillExisting) {
    const selectedIds = new Set(scanned.records.map((record) => record.raw.id));
    const { data: rows, error } = await db.from("source_records").select("id,exhibition_id,raw_payload,checksum,last_changed_at").eq("data_source_id", sourceId);
    if (error) result.errors.push({ message: "Existing Exhibition source load failed safely" });
    for (const row of rows || []) {
      const raw = row.raw_payload as ArtCommonsItem;
      if (!raw?.id || selectedIds.has(raw.id)) continue;
      if (!hasMinimumImportFields(raw)) continue;
      try {
        if (row.exhibition_id) await resolveRelations(db, row.exhibition_id as string, row.id as string, mapArtCommonsItem(raw), raw, artists, result, false);
        else await applyRecord(db, sourceId, { raw, normalized: mapArtCommonsItem(raw), checksum: row.checksum || checksumPayload(raw), existing: row as ExistingSource, classification: "new" }, artists, result);
        result.backfilled += 1;
      }
      catch { result.errors.push({ externalId: raw.id, message: "Backfill failed safely" }); }
    }
  }
  const today = tokyoDate();
  await refreshDailySyncPriorityTiers(db, today, result);
  result.venueTierChanges = countTierChanges(venueBefore, await tierSnapshot(db, "venues"));
  result.artistTierChanges = countTierChanges(artistBefore, await tierSnapshot(db, "artists"));
  result.resolutionMentionIds.venue = [...new Set(result.resolutionMentionIds.venue)];
  result.resolutionMentionIds.artist = [...new Set(result.resolutionMentionIds.artist)];
  const status = result.errors.length ? "partial" : "completed";
  result.durationMs = Date.now() - startedAt;
  await db.from("import_runs").update({ status, fetched_count: result.discovered, created_count: result.newExhibitions, updated_count: result.changedExhibitions, skipped_count: result.unchangedExhibitions, error_count: result.errors.length, errors: result.errors.length ? result.errors : null, source_hit_count: result.sourceHitCount, scanned_count: result.scanned, metrics: result, finished_at: new Date().toISOString() }).eq("id", result.runId);
  return result;
}
