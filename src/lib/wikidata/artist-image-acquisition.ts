import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  discoverPriorityArtistImageCandidate,
  type ArtistImageDiscoveryCandidate,
  type ArtistImageDiscoveryResult,
} from "./artist-image-discovery";
import type { WikidataArtist } from "./artist-types";

export const ARTIST_IMAGE_DISCOVERY_BATCH_LIMIT = 20;
export const ARTIST_IMAGE_DISCOVERY_CONCURRENCY = 3;
export const ARTIST_IMAGE_DISCOVERY_MAX_ATTEMPTS = 3;

export type ArtistImageManifestContract = {
  manifestId: string;
  manifestVersion: string;
  manifestChecksum: string;
};

export type ArtistImageDiscoveryInventoryRow = {
  id: string;
  manifest_id: string;
  manifest_rank: number;
  artist_id: string;
  wikidata_source_record_id: string;
  external_id: string;
  attempt_count: number;
};

type ArtistSourceRow = {
  id: string;
  artist_id: string | null;
  external_id: string;
  raw_payload: {
    normalized?: WikidataArtist;
    imageDiscoveryHints?: {
      p18?: string | null;
      commonsCategory?: string | null;
      wikipediaArticleTitle?: string | null;
      wikipediaLanguage?: "ja" | "en" | null;
    };
  } | null;
};

function sanitizedError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : fallback;
  return message.replace(/[\r\n\t]+/g, " ").slice(0, 500);
}

function assertRpc(error: unknown, fallback: string) {
  if (error) throw new Error(sanitizedError(error, fallback));
}

export function assertArtistImageSourceOwnership(row: ArtistImageDiscoveryInventoryRow, source: ArtistSourceRow | undefined) {
  const artist = source?.raw_payload?.normalized;
  const hints = source?.raw_payload?.imageDiscoveryHints;
  if (!source
    || source.id !== row.wikidata_source_record_id
    || source.artist_id !== row.artist_id
    || source.external_id !== row.external_id
    || artist?.qid !== row.external_id
    || !hints
    || (hints.p18 ?? null) !== (artist.imageFileTitle ?? null)
    || (hints.commonsCategory ?? null) !== (artist.commonsCategory ?? null)
    || (hints.wikipediaArticleTitle ?? null) !== (artist.wikipediaArticleTitle ?? null)
    || (hints.wikipediaLanguage ?? null) !== (artist.wikipediaLanguage ?? null)) {
    throw new Error("Artist image discovery source ownership or hint compatibility mismatch");
  }
  return artist;
}

export function artistImageCandidateSettlement(
  artist: WikidataArtist,
  candidate: ArtistImageDiscoveryCandidate,
) {
  const metadata = candidate.metadata;
  return {
    fileTitle: metadata.fileTitle,
    imageUrl: metadata.imageUrl,
    thumbnailUrl: metadata.thumbnailUrl,
    sourceUrl: metadata.sourceUrl,
    author: metadata.author,
    credit: metadata.credit,
    licenseShortName: metadata.licenseShortName,
    licenseUrl: metadata.licenseUrl,
    usageTerms: metadata.usageTerms,
    artistName: artist.name,
    discoverySource: candidate.discoverySource,
    subjectType: candidate.subjectType,
    raw: metadata.raw,
    checksum: createHash("sha256").update(JSON.stringify(metadata.raw)).digest("hex"),
  };
}

export async function bootstrapArtistImageDiscoveryInventory(
  db: SupabaseClient,
  manifest: ArtistImageManifestContract,
) {
  const { data, error } = await db.rpc("bootstrap_artist_image_discovery_inventory", {
    p_manifest_id: manifest.manifestId,
    p_manifest_version: manifest.manifestVersion,
    p_manifest_checksum: manifest.manifestChecksum,
  });
  assertRpc(error, "Artist image discovery bootstrap failed");
  return data as { manifestId: string; eligibleCount: number; insertedCount: number; existingCount: number };
}

export async function createArtistImageDiscoveryRun(
  db: SupabaseClient,
  input: ArtistImageManifestContract & { dataSourceId: string; rankMin: number; rankMax: number },
) {
  const id = randomUUID();
  const { error } = await db.from("import_runs").insert({
    id,
    data_source_id: input.dataSourceId,
    status: "running",
    operation_type: "wikidata_artist_image_discovery",
    metrics: {
      manifestId: input.manifestId,
      manifestVersion: input.manifestVersion,
      manifestChecksum: input.manifestChecksum,
      manifestRankMin: input.rankMin,
      manifestRankMax: input.rankMax,
      candidatePersistenceOnly: true,
      primaryMutation: false,
      storageMutation: false,
      rightsApproval: false,
    },
  });
  if (error) throw new Error(`Artist image discovery run creation failed: ${error.message}`);
  return id;
}

type RunningArtistImageImport = {
  id: string;
  metrics: Record<string, unknown> | null;
};

export async function recoverExpiredArtistImageDiscoveryRun(
  db: SupabaseClient,
  expected: ArtistImageManifestContract & { rankMin: number; rankMax: number },
) {
  const { data, error } = await db.from("import_runs")
    .select("id,metrics")
    .eq("operation_type", "wikidata_artist_image_discovery")
    .eq("status", "running")
    .limit(2);
  if (error) throw new Error(`Check running Artist image discovery: ${error.message}`);
  const running = (data || []) as RunningArtistImageImport[];
  if (running.length > 1) {
    throw new Error("Multiple running Artist image discoveries violate the execution contract.");
  }
  if (!running.length) return { recovered: false, releasedClaims: 0 };

  const metrics = running[0].metrics || {};
  if (metrics.manifestId !== expected.manifestId
    || metrics.manifestVersion !== expected.manifestVersion
    || metrics.manifestChecksum !== expected.manifestChecksum
    || Number(metrics.manifestRankMin) !== expected.rankMin
    || Number(metrics.manifestRankMax) !== expected.rankMax
    || metrics.candidatePersistenceOnly !== true
    || metrics.primaryMutation !== false
    || metrics.storageMutation !== false
    || metrics.rightsApproval !== false) {
    throw new Error("Running Artist image discovery is outside the approved Manifest rank recovery boundary.");
  }

  const { data: recovery, error: recoveryError } = await db.rpc(
    "recover_stale_artist_image_discovery_run",
    { p_run_id: running[0].id },
  );
  if (recoveryError) {
    throw new Error(`Another Artist image discovery run is active or not safely recoverable: ${recoveryError.message}`);
  }
  const result = recovery as { releasedClaims?: number } | null;
  return { recovered: true, releasedClaims: Number(result?.releasedClaims || 0) };
}

export async function claimArtistImageDiscoveryInventory(
  db: SupabaseClient,
  input: ArtistImageManifestContract & { runId: string; rankMin?: number; rankMax?: number; limit?: number },
) {
  const limit = Math.max(1, Math.min(50, Math.floor(input.limit ?? ARTIST_IMAGE_DISCOVERY_BATCH_LIMIT)));
  const { data, error } = await db.rpc("claim_artist_image_discovery_inventory", {
    p_manifest_id: input.manifestId,
    p_manifest_version: input.manifestVersion,
    p_manifest_checksum: input.manifestChecksum,
    p_run_id: input.runId,
    p_rank_min: input.rankMin ?? 1,
    p_rank_max: input.rankMax ?? 4_715,
    p_limit: limit,
    p_lease_seconds: 300,
  });
  assertRpc(error, "Artist image discovery claim failed");
  return (data || []) as ArtistImageDiscoveryInventoryRow[];
}

async function loadClaimedSources(db: SupabaseClient, rows: ArtistImageDiscoveryInventoryRow[]) {
  const result = new Map<string, ArtistSourceRow>();
  for (let offset = 0; offset < rows.length; offset += 50) {
    const ids = rows.slice(offset, offset + 50).map((row) => row.wikidata_source_record_id);
    const { data, error } = await db.from("source_records")
      .select("id,artist_id,external_id,raw_payload")
      .in("id", ids);
    if (error) throw new Error(`Artist image source load failed: ${error.message}`);
    for (const source of (data || []) as ArtistSourceRow[]) result.set(source.id, source);
  }
  return result;
}

async function settleArtistImageDiscovery(
  db: SupabaseClient,
  input: {
    runId: string;
    inventoryId: string;
    artist: WikidataArtist;
    discovery: ArtistImageDiscoveryResult;
  },
) {
  const candidates = input.discovery.candidates.map((candidate) => artistImageCandidateSettlement(input.artist, candidate));
  const { data, error } = await db.rpc("settle_artist_image_discovery_inventory", {
    p_run_id: input.runId,
    p_inventory_id: input.inventoryId,
    p_outcome: candidates.length ? "completed" : "no_candidate",
    p_candidates: candidates,
    p_trace: input.discovery.trace,
    p_provider_request_count: input.discovery.providerRequests,
    p_provider_response_bytes: input.discovery.providerResponseBytes,
  });
  assertRpc(error, "Artist image discovery settlement failed");
  return data as {
    outcome: "completed" | "no_candidate";
    saved: number;
    added: number;
    primaryBefore: number;
    primaryChanged: false;
    storageObjectsWritten: 0;
    rightsApproved: 0;
  };
}

async function retryArtistImageDiscovery(
  db: SupabaseClient,
  input: { runId: string; inventoryId: string; error: unknown; permanent: boolean },
) {
  const { data, error } = await db.rpc("retry_artist_image_discovery_inventory", {
    p_inventory_id: input.inventoryId,
    p_run_id: input.runId,
    p_error: sanitizedError(input.error, "Transient Artist image provider failure"),
    p_retry_after_seconds: 60,
    p_max_attempts: ARTIST_IMAGE_DISCOVERY_MAX_ATTEMPTS,
    p_permanent: input.permanent,
  });
  assertRpc(error, "Artist image discovery retry settlement failed");
  return data as ArtistImageDiscoveryInventoryRow & { state: "retry" | "permanent_failure" };
}

export function isTransientArtistImageProviderError(error: unknown) {
  if (!(error instanceof Error)) return false;
  if (["AbortError", "TimeoutError"].includes(error.name)) return true;
  if (error instanceof TypeError) return true;
  return /(?:HTTP\s+(?:408|425|429|5\d\d)\b|timed?\s*out|timeout|ECONN|ENET|EAI_AGAIN|socket|fetch failed|temporar(?:y|ily)|rate limit)/i.test(error.message);
}

/**
 * Stops assigning new work after the first integrity/persistence failure, waits
 * for already in-flight work to finish, and only then rejects. This guarantees
 * that the caller releases claims after every worker has stopped settling.
 */
export async function mapConcurrentFailClosed<T, R>(
  items: T[],
  concurrency: number,
  work: (item: T) => Promise<R>,
) {
  const results = new Array<R>(items.length);
  let cursor = 0;
  let firstError: unknown;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length && firstError === undefined) {
      const index = cursor;
      cursor += 1;
      try {
        results[index] = await work(items[index]);
      } catch (error) {
        firstError ??= error;
      }
    }
  }));
  if (firstError !== undefined) throw firstError;
  return results;
}

export async function consumeArtistImageDiscoveryBatch(
  db: SupabaseClient,
  input: ArtistImageManifestContract & {
    runId: string;
    rankMin?: number;
    rankMax?: number;
    limit?: number;
    concurrency?: number;
    discover?: typeof discoverPriorityArtistImageCandidate;
  },
) {
  const claimed = await claimArtistImageDiscoveryInventory(db, input);
  if (!claimed.length) return {
    claimed: 0,
    completed: 0,
    noCandidate: 0,
    retry: 0,
    permanentFailure: 0,
    candidatesAdded: 0,
    providerRequests: 0,
    providerResponseBytes: 0,
    providerFailureAttempts: 0,
    primaryChanged: 0,
    storageObjectsWritten: 0,
    rightsApproved: 0,
    dbRequests: 1,
  };

  const sources = await loadClaimedSources(db, claimed);
  const discover = input.discover ?? discoverPriorityArtistImageCandidate;
  const results = await mapConcurrentFailClosed(
    claimed,
    Math.max(1, Math.min(5, Math.floor(input.concurrency ?? ARTIST_IMAGE_DISCOVERY_CONCURRENCY))),
    async (row) => {
      const artist = assertArtistImageSourceOwnership(row, sources.get(row.wikidata_source_record_id));
      let discovery: ArtistImageDiscoveryResult;
      try {
        discovery = await discover(artist);
      } catch (error) {
        const retried = await retryArtistImageDiscovery(db, {
          runId: input.runId,
          inventoryId: row.id,
          error,
          permanent: !isTransientArtistImageProviderError(error),
        });
        return { kind: retried.state, error } as const;
      }
      // Persistence/ownership failures are integrity failures, not provider
      // retries. Let them fail closed so the caller releases the remaining
      // claims and stops the run for investigation.
      const settled = await settleArtistImageDiscovery(db, {
        runId: input.runId,
        inventoryId: row.id,
        artist,
        discovery,
      });
      return { kind: settled.outcome, discovery, settled } as const;
    },
  );

  return results.reduce((summary, result) => {
    if (result.kind === "completed" || result.kind === "no_candidate") {
      summary[result.kind === "completed" ? "completed" : "noCandidate"] += 1;
      summary.candidatesAdded += result.settled.added;
      summary.providerRequests += result.discovery.providerRequests;
      summary.providerResponseBytes += result.discovery.providerResponseBytes;
      summary.primaryChanged += Number(result.settled.primaryChanged);
      summary.storageObjectsWritten += result.settled.storageObjectsWritten;
      summary.rightsApproved += result.settled.rightsApproved;
    } else {
      summary[result.kind === "retry" ? "retry" : "permanentFailure"] += 1;
      summary.providerFailureAttempts += 1;
    }
    return summary;
  }, {
    claimed: claimed.length,
    completed: 0,
    noCandidate: 0,
    retry: 0,
    permanentFailure: 0,
    candidatesAdded: 0,
    providerRequests: 0,
    providerResponseBytes: 0,
    providerFailureAttempts: 0,
    primaryChanged: 0,
    storageObjectsWritten: 0,
    rightsApproved: 0,
    dbRequests: 1 + Math.ceil(claimed.length / 50) + claimed.length,
  });
}

export async function releaseArtistImageDiscoveryClaims(
  db: SupabaseClient,
  input: { runId: string; error: unknown },
) {
  const { data, error } = await db.rpc("release_artist_image_discovery_claims", {
    p_run_id: input.runId,
    p_error: sanitizedError(input.error, "Artist image discovery run interrupted"),
  });
  assertRpc(error, "Artist image discovery claim release failed");
  return Number(data || 0);
}
