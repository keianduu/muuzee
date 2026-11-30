import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchApjShuzoAcquisitionPage } from "./apj-shuzo-client";
import { resolveVenues, venueResolutionKey, type VenueResolution } from "@/lib/venue-resolution/shared";
import type { WorkSourceCandidate } from "./types";

export const WORK_ACQUISITION_CANDIDATE_CAP = 5;
export const WORK_ACQUISITION_CLAIM_MAX = 50;

export type WorkScopeContract = {
  scopeId: string;
  scopeVersion: string;
  scopeChecksum: string;
  rankMin: number;
  rankMax: number;
};

type ClaimedWorkInventory = {
  id: string;
  rank: number;
  parent_manifest_rank: number;
  artist_id: string;
  artist_qid: string;
  apj_artist_id: string;
  attempt_count: number;
};

type Artist = { id: string; name: string; name_en: string | null; aliases: string[] | null };

export function safeWorkAcquisitionError(error: unknown) {
  let message: string;
  if (error instanceof Error) {
    message = error.message;
  } else if (error && typeof error === "object") {
    const value = error as { message?: unknown; code?: unknown; hint?: unknown };
    message = [value.message, value.code && `code=${value.code}`, value.hint && `hint=${value.hint}`]
      .filter((part): part is string => typeof part === "string" && part.length > 0)
      .join(" | ") || "Unknown structured provider or database error";
  } else {
    message = String(error);
  }
  return message.replace(/[\r\n\t]+/g, " ").slice(0, 500);
}

export function workAcquisitionFailureRelease(error: unknown, now = new Date()) {
  return {
    state: "pending",
    claimed_run_id: null,
    lease_expires_at: null,
    next_attempt_at: now.toISOString(),
    last_error: safeWorkAcquisitionError(error),
    result_status: "worker_failure_released",
    processed_at: null,
  };
}

function assertRpc(error: unknown, fallback: string) {
  if (error) throw new Error(`${fallback}: ${safeWorkAcquisitionError(error)}`);
}

export function isRetryableWorkAcquisitionError(error: unknown) {
  const message = safeWorkAcquisitionError(error);
  return /\b(?:429|502|503|504)\b|rate.?limit|timed? ?out|timeout|fetch failed|network|ECONN(?:RESET|REFUSED|ABORTED)|EAI_AGAIN|ENET(?:UNREACH|DOWN)|socket hang up/i.test(message)
    && !/identity|owner|contract|scope|rank|boundary|outside|security|permission|forbidden|unauthorized|RLS|row.level|duplicate|publication|provenance|integrity|schema is unknown/i.test(message);
}

export async function claimWorkAcquisitionInventory(
  db: SupabaseClient,
  input: WorkScopeContract & { runId: string; limit: number },
) {
  const limit = Math.max(1, Math.min(WORK_ACQUISITION_CLAIM_MAX, Math.floor(input.limit)));
  const { data, error } = await db.rpc("claim_work_acquisition_inventory", {
    p_scope_id: input.scopeId,
    p_scope_version: input.scopeVersion,
    p_scope_checksum: input.scopeChecksum,
    p_run_id: input.runId,
    p_limit: limit,
    p_lease_seconds: 300,
  });
  assertRpc(error, "Work acquisition Inventory claim failed");
  return (data || []) as ClaimedWorkInventory[];
}

function candidateSettlement(candidate: WorkSourceCandidate, resolution: VenueResolution | undefined) {
  const rawPayload = candidate.raw;
  return {
    sourceKey: "apj_shuzo",
    externalId: candidate.externalId,
    sourceUrl: candidate.sourceUrl,
    title: candidate.title,
    titleJa: candidate.titleJa,
    titleEn: candidate.titleEn,
    titleOriginal: candidate.titleOriginal,
    originalLanguage: candidate.originalLanguage,
    yearText: candidate.yearText,
    createdYearFrom: candidate.createdYearFrom,
    createdYearTo: candidate.createdYearTo,
    sourceArtistName: candidate.artistName,
    sourceVenueName: candidate.venueName,
    matchedVenueId: resolution?.venueId ?? null,
    venueCandidateIds: resolution?.candidateIds ?? [],
    venueMatchMethod: resolution?.matchMethod ?? null,
    venueMatchReason: resolution?.reason ?? null,
    holdingType: candidate.holdingType,
    presentationType: candidate.presentationType,
    presentationStatus: candidate.presentationStatus,
    accessionNumber: candidate.accessionNumber,
    sourceIdentity: {
      sourceKey: candidate.sourceKey,
      externalId: candidate.externalId,
      ...(candidate.accessionNumber ? { accessionNumber: candidate.accessionNumber } : {}),
    },
    creatorVerified: candidate.creatorVerified,
    rawPayload,
    checksum: createHash("sha256").update(JSON.stringify(rawPayload)).digest("hex"),
  };
}

async function retryInventory(db: SupabaseClient, inventoryId: string, runId: string, error: unknown) {
  const { data, error: retryError } = await db.rpc("retry_work_acquisition_inventory", {
    p_inventory_id: inventoryId,
    p_run_id: runId,
    p_error: safeWorkAcquisitionError(error),
  });
  assertRpc(retryError, "Work acquisition retry settlement failed");
  return data as { retryScheduled?: boolean; terminalReview?: boolean } | null;
}

export async function consumeWorkAcquisitionBatch(
  db: SupabaseClient,
  input: WorkScopeContract & {
    runId: string;
    limit?: number;
    fetchPage?: typeof fetchApjShuzoAcquisitionPage;
  },
) {
  const claimed = await claimWorkAcquisitionInventory(db, {
    ...input,
    limit: input.limit ?? 20,
  });
  const metrics = {
    claimed: claimed.length,
    processed: 0,
    candidates: 0,
    adopted: 0,
    review: 0,
    retries: 0,
    providerRequests: 0,
    providerResponseBytes: 0,
    dbRequests: 1,
    claimedInventory: claimed.map((item) => ({ id: item.id, rank: item.rank, artistId: item.artist_id })),
  };
  if (!claimed.length) return metrics;

  const { data: artistRows, error: artistError } = await db.from("artists")
    .select("id,name,name_en,aliases")
    .in("id", claimed.map((item) => item.artist_id));
  assertRpc(artistError, "Work acquisition Artist lookup failed");
  metrics.dbRequests += 1;
  const artists = new Map(((artistRows || []) as Artist[]).map((artist) => [artist.id, artist]));

  for (const inventory of claimed) {
    const artist = artists.get(inventory.artist_id);
    if (!artist) throw new Error("Work acquisition scope references a missing Canonical Artist");
    try {
      const page = await (input.fetchPage ?? fetchApjShuzoAcquisitionPage)({
        name: artist.name,
        name_en: artist.name_en,
        aliases: artist.aliases || [],
        apjArtistId: inventory.apj_artist_id,
      }, WORK_ACQUISITION_CANDIDATE_CAP);
      metrics.providerRequests += 1;
      metrics.providerResponseBytes += page.responseBytes;
      const venueInputs = page.candidates.map((candidate) => ({ sourceName: candidate.venueName }));
      const resolutions = await resolveVenues(db, venueInputs);
      metrics.dbRequests += venueInputs.length ? 1 : 0;
      const settlements = page.candidates.map((candidate, index) => candidateSettlement(
        candidate,
        resolutions.get(venueResolutionKey(venueInputs[index])),
      ));
      const { data, error } = await db.rpc("settle_apj_work_acquisition_artist", {
        p_scope_id: input.scopeId,
        p_scope_version: input.scopeVersion,
        p_scope_checksum: input.scopeChecksum,
        p_run_id: input.runId,
        p_inventory_id: inventory.id,
        p_candidates: settlements,
        p_provider_status: settlements.length ? "success" : "no_candidate",
        p_provider_metrics: {
          page: page.page,
          sourceRows: page.sourceRows,
          resultCeiling: page.resultCeiling,
          truncated: page.truncated,
          responseBytes: page.responseBytes,
        },
      });
      assertRpc(error, "Work acquisition atomic Artist settlement failed");
      metrics.dbRequests += 1;
      const result = data as { candidates?: number; adopted?: number; review?: number } | null;
      metrics.processed += 1;
      metrics.candidates += result?.candidates ?? 0;
      metrics.adopted += result?.adopted ?? 0;
      metrics.review += result?.review ?? 0;
    } catch (error) {
      if (!isRetryableWorkAcquisitionError(error)) throw error;
      const result = await retryInventory(db, inventory.id, input.runId, error);
      metrics.dbRequests += 1;
      metrics.retries += Number(Boolean(result?.retryScheduled || result?.terminalReview));
    }
  }
  return metrics;
}

export async function runWorkInitialAcquisitionBatch(
  db: SupabaseClient,
  input: WorkScopeContract & { limit?: number; fetchPage?: typeof fetchApjShuzoAcquisitionPage },
) {
  if (!/^[0-9a-f]{64}$/.test(input.scopeChecksum)
      || !Number.isInteger(input.rankMin) || !Number.isInteger(input.rankMax)
      || input.rankMin < 1 || input.rankMax < input.rankMin) {
    throw new Error("Work acquisition scope/rank contract is invalid");
  }
  const { data: scope, error: scopeError } = await db.from("work_acquisition_scopes")
    .select("id,data_source_id,version,checksum,candidate_cap,item_count")
    .eq("id", input.scopeId).eq("version", input.scopeVersion).eq("checksum", input.scopeChecksum).single();
  assertRpc(scopeError, "Work acquisition scope lookup failed");
  if (!scope || scope.candidate_cap !== WORK_ACQUISITION_CANDIDATE_CAP || input.rankMax > scope.item_count) {
    throw new Error("Work acquisition scope count/cap contract mismatch");
  }
  const { data: runningRows, error: runningError } = await db.from("import_runs")
    .select("id,started_at")
    .eq("operation_type", "apj_work_initial_acquisition")
    .eq("status", "running")
    .order("started_at", { ascending: true });
  assertRpc(runningError, "Work acquisition running-run lookup failed");
  if (runningRows?.length) {
    if (runningRows.length !== 1) throw new Error("Work acquisition single-running invariant is broken");
    const existing = runningRows[0];
    if (Date.now() - new Date(existing.started_at).getTime() < 5 * 60_000) {
      throw new Error("Work acquisition already has an active running run");
    }
    const { error: recoveryError } = await db.rpc("recover_stale_work_acquisition_run", {
      p_run_id: existing.id,
    });
    assertRpc(recoveryError, "Work acquisition stale-run recovery failed");
  }
  const limit = Math.max(1, Math.min(WORK_ACQUISITION_CLAIM_MAX, Math.floor(input.limit ?? 20)));
  const { data: run, error: runError } = await db.from("import_runs").insert({
    data_source_id: scope.data_source_id,
    operation_type: "apj_work_initial_acquisition",
    status: "running",
    requested_count: limit,
    metrics: {
      scopeId: scope.id,
      scopeVersion: scope.version,
      scopeChecksum: scope.checksum,
      rankMin: input.rankMin,
      rankMax: input.rankMax,
      candidateCap: scope.candidate_cap,
      imageAcquisitionExecuted: false,
      publicationExecuted: false,
    },
  }).select("id").single();
  assertRpc(runError, "Work acquisition run creation failed");
  if (!run) throw new Error("Work acquisition run is missing");
  try {
    const result = await consumeWorkAcquisitionBatch(db, { ...input, runId: run.id, limit, fetchPage: input.fetchPage });
    const { error } = await db.from("import_runs").update({
      status: "completed",
      fetched_count: result.claimed,
      created_count: result.adopted,
      skipped_count: result.review,
      error_count: result.retries,
      metrics: { ...result, rankMin: input.rankMin, rankMax: input.rankMax, candidateCap: scope.candidate_cap },
      finished_at: new Date().toISOString(),
    }).eq("id", run.id);
    assertRpc(error, "Work acquisition run finalization failed");
    return { runId: run.id, ...result };
  } catch (error) {
    const { error: releaseError } = await db.from("work_acquisition_inventory")
      .update(workAcquisitionFailureRelease(error))
      .eq("claimed_run_id", run.id)
      .eq("state", "processing");
    const finalError = releaseError
      ? new Error(`${safeWorkAcquisitionError(error)}; Work claim cleanup failed: ${safeWorkAcquisitionError(releaseError)}`)
      : error;
    const { error: finalizationError } = await db.from("import_runs").update({
      status: "failed",
      error_count: 1,
      errors: [{ message: safeWorkAcquisitionError(finalError) }],
      finished_at: new Date().toISOString(),
    }).eq("id", run.id);
    if (finalizationError) throw new Error(`${safeWorkAcquisitionError(finalError)}; Work run finalization failed`);
    throw finalError;
  }
}
