import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { discoverVenueImageFiles, type DiscoveredVenueImage } from "./image-discovery";
import { getCommonsImageMetadata } from "@/lib/wikimedia-commons/client";
import {
  classifyVenueImageProviderFailure,
  safeVenueImageOperationalError,
  type VenueImageProviderFailureKind,
} from "@/lib/security/safe-operational-error";

export const VENUE_IMAGE_DISCOVERY_BATCH_LIMIT = 20;
export const VENUE_IMAGE_DISCOVERY_CONCURRENCY = 3;
export const VENUE_IMAGE_DISCOVERY_CANDIDATE_LIMIT = 3;
export const VENUE_IMAGE_DISCOVERY_MAX_ATTEMPTS = 3;

export type VenueImageScopeContract = {
  scopeId: string;
  scopeVersion: string;
  scopeChecksum: string;
};

export type VenueImageScopeMember = {
  venueId: string;
  qids: string[];
};

export type VenueImageDiscoveryInventoryRow = {
  id: string;
  scope_id: string;
  ordinal: number;
  venue_id: string;
  attempt_count: number;
};

type ClaimedVenue = VenueImageDiscoveryInventoryRow & {
  venue: {
    id: string;
    name: string;
    name_en: string | null;
    official_url?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  };
  qids: string[];
};

type CandidateSettlement = {
  qid: string;
  fileTitle: string;
  imageUrl: string;
  thumbnailUrl: string | null;
  sourceUrl: string;
  author: string | null;
  credit: string | null;
  licenseShortName: string | null;
  licenseUrl: string | null;
  usageTerms: string | null;
  venueName: string;
  discoverySource: DiscoveredVenueImage["discoverySource"];
  raw: Record<string, unknown>;
  checksum: string;
};

export class VenueImageProviderFailure extends Error {
  readonly kind: VenueImageProviderFailureKind;

  constructor(kind: VenueImageProviderFailureKind) {
    super(`Venue image provider failed (${kind}). Provider output was suppressed.`);
    this.name = "VenueImageProviderFailure";
    this.kind = kind;
  }
}

function assertRpc(error: unknown, fallback: string) {
  if (error) throw new Error(safeVenueImageOperationalError(error, fallback));
}

export function canonicalVenueImageScopeContent(input: {
  policyVersion: string;
  manifestChecksum: string;
  venues: VenueImageScopeMember[];
}) {
  return JSON.stringify({
    policyVersion: input.policyVersion,
    manifestChecksum: input.manifestChecksum,
    venues: [...input.venues]
      .map((venue) => ({ venueId: venue.venueId, qids: [...new Set(venue.qids)].sort() }))
      .sort((a, b) => a.venueId.localeCompare(b.venueId)),
  });
}

export function venueImageScopeChecksum(content: string) {
  return createHash("sha256").update(content).digest("hex");
}

export async function createVenueImageDiscoveryRun(
  db: SupabaseClient,
  input: VenueImageScopeContract & { dataSourceId: string },
) {
  const id = randomUUID();
  const { error } = await db.from("import_runs").insert({
    id,
    data_source_id: input.dataSourceId,
    status: "running",
    operation_type: "wikimedia_venue_image_discovery",
    metrics: {
      scopeId: input.scopeId,
      scopeVersion: input.scopeVersion,
      scopeChecksum: input.scopeChecksum,
      candidatePersistenceOnly: true,
      primaryMutation: false,
      storageMutation: false,
      rightsApproval: false,
      publicationMutation: false,
    },
  });
  if (error) throw new Error(safeVenueImageOperationalError(error, "Venue image discovery run creation"));
  return id;
}

export async function recoverExpiredVenueImageDiscoveryRun(
  db: SupabaseClient,
  expected: VenueImageScopeContract,
) {
  const { data, error } = await db.from("import_runs")
    .select("id,metrics")
    .eq("operation_type", "wikimedia_venue_image_discovery")
    .eq("status", "running")
    .limit(2);
  if (error) throw new Error(safeVenueImageOperationalError(error, "Check running Venue image discovery"));
  const running = (data || []) as Array<{ id: string; metrics: Record<string, unknown> | null }>;
  if (running.length > 1) throw new Error("Multiple running Venue image discoveries violate the execution contract.");
  if (!running.length) return { recovered: false, releasedClaims: 0 };
  const metrics = running[0].metrics || {};
  if (metrics.scopeId !== expected.scopeId
    || metrics.scopeVersion !== expected.scopeVersion
    || metrics.scopeChecksum !== expected.scopeChecksum
    || metrics.candidatePersistenceOnly !== true
    || metrics.primaryMutation !== false
    || metrics.storageMutation !== false
    || metrics.rightsApproval !== false
    || metrics.publicationMutation !== false) {
    throw new Error("Running Venue image discovery is outside the approved immutable Scope.");
  }
  const { data: recovered, error: recoveryError } = await db.rpc("recover_stale_venue_image_discovery_run", {
    p_run_id: running[0].id,
  });
  if (recoveryError) throw new Error(safeVenueImageOperationalError(recoveryError, "Venue image discovery recovery"));
  const result = recovered as { releasedClaims?: number } | null;
  return { recovered: true, releasedClaims: Number(result?.releasedClaims || 0) };
}

export async function claimVenueImageDiscoveryInventory(
  db: SupabaseClient,
  input: VenueImageScopeContract & { runId: string; limit?: number; ordinalLimit?: number },
) {
  const { data, error } = await db.rpc("claim_venue_image_discovery_inventory", {
    p_scope_id: input.scopeId,
    p_scope_version: input.scopeVersion,
    p_scope_checksum: input.scopeChecksum,
    p_run_id: input.runId,
    p_limit: Math.max(1, Math.min(50, Math.floor(input.limit ?? VENUE_IMAGE_DISCOVERY_BATCH_LIMIT))),
    p_ordinal_limit: input.ordinalLimit ?? null,
    p_lease_seconds: 300,
  });
  assertRpc(error, "Venue image discovery claim failed");
  return (data || []) as VenueImageDiscoveryInventoryRow[];
}

export function isTransientVenueImageProviderError(error: unknown) {
  return error instanceof VenueImageProviderFailure
    ? error.kind === "retryable_provider_failure"
    : classifyVenueImageProviderFailure(error) === "retryable_provider_failure";
}

export async function mapVenueImageDiscoveryFailClosed<T, R>(
  items: T[],
  concurrency: number,
  work: (item: T) => Promise<R>,
) {
  const output = new Array<R>(items.length);
  let cursor = 0;
  let firstError: unknown;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length && firstError === undefined) {
      const index = cursor++;
      try {
        output[index] = await work(items[index]);
      } catch (error) {
        firstError ??= error;
      }
    }
  }));
  if (firstError !== undefined) throw firstError;
  return output;
}

async function loadClaimedVenues(db: SupabaseClient, rows: VenueImageDiscoveryInventoryRow[]) {
  const venueIds = rows.map((row) => row.venue_id);
  const [{ data: venues, error: venueError }, { data: items, error: itemError }, { data: identities, error: identityError }] = await Promise.all([
    db.from("venues").select("id,name,name_en,official_url,latitude,longitude").in("id", venueIds),
    db.from("venue_image_discovery_scope_items")
      .select("scope_id,ordinal,venue_id,wikidata_qids")
      .in("venue_id", venueIds)
      .in("scope_id", [...new Set(rows.map((row) => row.scope_id))]),
    db.from("venue_external_match_candidates")
      .select("venue_id,external_id")
      .in("venue_id", venueIds)
      .eq("provider", "wikidata")
      .eq("status", "matched"),
  ]);
  if (venueError || itemError || identityError) {
    throw new Error(safeVenueImageOperationalError(venueError || itemError || identityError, "Venue image Scope load"));
  }
  const venueMap = new Map((venues || []).map((venue) => [venue.id as string, venue as ClaimedVenue["venue"]]));
  const itemMap = new Map((items || []).map((item) => [`${item.scope_id}:${item.ordinal}`, item]));
  const identityMap = new Map<string, string[]>();
  for (const identity of identities || []) {
    identityMap.set(identity.venue_id, [...(identityMap.get(identity.venue_id) || []), identity.external_id].sort());
  }
  return rows.map((row): ClaimedVenue => {
    const venue = venueMap.get(row.venue_id);
    const item = itemMap.get(`${row.scope_id}:${row.ordinal}`) as { venue_id: string; wikidata_qids: string[] } | undefined;
    if (!venue || !item || item.venue_id !== row.venue_id) {
      throw new Error("Venue image discovery Scope ownership mismatch");
    }
    const scopeQids = [...(item.wikidata_qids || [])].sort();
    const liveQids = identityMap.get(row.venue_id) || [];
    if (JSON.stringify(scopeQids) !== JSON.stringify(liveQids)) {
      throw new Error("Venue image discovery live identity ownership mismatch");
    }
    return { ...row, venue, qids: item.wikidata_qids || [] };
  });
}

export async function discoverVenueImageCandidates(
  claimed: Pick<ClaimedVenue, "venue" | "qids">,
  dependencies: {
    discoverFiles?: typeof discoverVenueImageFiles;
    getMetadata?: typeof getCommonsImageMetadata;
  } = {},
) {
  if (!claimed.qids.length) {
    return {
      outcome: "official_research" as const,
      candidates: [],
      trace: [{ source: "official_research", result: "wikidata_identity_missing" }],
      providerRequests: 0,
      providerRequestCountKind: "estimated" as const,
      providerResponseBytes: null,
      providerFailureCount: 0,
    };
  }
  const discoverFiles = dependencies.discoverFiles ?? discoverVenueImageFiles;
  const getMetadata = dependencies.getMetadata ?? getCommonsImageMetadata;
  const selected = new Map<string, { qid: string; file: DiscoveredVenueImage }>();
  const trace: Array<Record<string, unknown>> = [];
  let providerRequests = 0;
  const failures: VenueImageProviderFailureKind[] = [];
  for (const qid of claimed.qids) {
    const result = await discoverFiles({
      qid,
      venueName: claimed.venue.name,
      venueNameEn: claimed.venue.name_en,
      officialUrl: claimed.venue.official_url,
      latitude: claimed.venue.latitude,
      longitude: claimed.venue.longitude,
    });
    providerRequests += 1 + result.trace.filter((entry) => ["commons_category", "wikipedia_article"].includes(String(entry.source))
      && !["category_missing", "article_missing"].includes(String(entry.status))).length;
    failures.push(...result.failures.map((failure) => failure.kind));
    trace.push({ qid, stages: result.trace });
    for (const file of result.files) {
      const key = file.fileTitle.replace(/^File:/i, "").toLowerCase();
      const current = selected.get(key);
      if (!current || file.score > current.file.score) selected.set(key, { qid, file });
    }
  }
  const files = [...selected.values()]
    .sort((a, b) => b.file.score - a.file.score || a.file.fileTitle.localeCompare(b.file.fileTitle))
    .slice(0, VENUE_IMAGE_DISCOVERY_CANDIDATE_LIMIT);
  const candidates: CandidateSettlement[] = [];
  for (const { qid, file } of files) {
    providerRequests += 1;
    let metadata: Awaited<ReturnType<typeof getCommonsImageMetadata>>;
    try {
      metadata = await getMetadata(file.fileTitle);
    } catch (error) {
      const kind = classifyVenueImageProviderFailure(error);
      failures.push(kind);
      trace.push({ qid, source: "commons_metadata", fileTitle: file.fileTitle, status: kind });
      continue;
    }
    if (!metadata?.sourceUrl) {
      failures.push("permanent_provider_failure");
      trace.push({ qid, source: "commons_metadata", fileTitle: file.fileTitle, status: "permanent_provider_failure" });
      continue;
    }
    candidates.push({
      qid,
      fileTitle: metadata.fileTitle,
      imageUrl: metadata.imageUrl,
      thumbnailUrl: metadata.thumbnailUrl,
      sourceUrl: metadata.sourceUrl,
      author: metadata.author,
      credit: metadata.credit,
      licenseShortName: metadata.licenseShortName,
      licenseUrl: metadata.licenseUrl,
      usageTerms: metadata.usageTerms,
      venueName: claimed.venue.name,
      discoverySource: file.discoverySource,
      raw: metadata.raw as Record<string, unknown>,
      checksum: createHash("sha256").update(JSON.stringify(metadata.raw)).digest("hex"),
    });
  }
  if (!candidates.length && failures.length) {
    throw new VenueImageProviderFailure(
      failures.includes("retryable_provider_failure") ? "retryable_provider_failure" : "permanent_provider_failure",
    );
  }
  return {
    outcome: candidates.length ? "completed" as const : "no_candidate" as const,
    candidates,
    trace,
    providerRequests,
    providerRequestCountKind: "estimated" as const,
    providerResponseBytes: null,
    providerFailureCount: failures.length,
  };
}

async function retryVenueImageDiscovery(db: SupabaseClient, input: {
  runId: string;
  inventoryId: string;
  error: unknown;
  permanent: boolean;
}) {
  const { data, error } = await db.rpc("retry_venue_image_discovery_inventory", {
    p_inventory_id: input.inventoryId,
    p_run_id: input.runId,
    p_error: safeVenueImageOperationalError(input.error, "Venue image provider operation"),
    p_retry_after_seconds: 60,
    p_max_attempts: VENUE_IMAGE_DISCOVERY_MAX_ATTEMPTS,
    p_permanent: input.permanent,
  });
  assertRpc(error, "Venue image discovery retry settlement failed");
  return data as { state: "retry" | "permanent_failure" };
}

export async function consumeVenueImageDiscoveryBatch(
  db: SupabaseClient,
  input: VenueImageScopeContract & {
    runId: string;
    limit?: number;
    ordinalLimit?: number;
    concurrency?: number;
    discover?: typeof discoverVenueImageCandidates;
  },
) {
  const claimedRows = await claimVenueImageDiscoveryInventory(db, input);
  if (!claimedRows.length) return { claimed: 0, completed: 0, noCandidate: 0, officialResearch: 0, retry: 0, permanentFailure: 0, partialSuccess: 0, candidatesAdded: 0, providerRequests: 0, providerFailures: 0 };
  const claimed = await loadClaimedVenues(db, claimedRows);
  const discover = input.discover ?? discoverVenueImageCandidates;
  const results = await mapVenueImageDiscoveryFailClosed(
    claimed,
    Math.max(1, Math.min(5, Math.floor(input.concurrency ?? VENUE_IMAGE_DISCOVERY_CONCURRENCY))),
    async (row) => {
      let discovery: Awaited<ReturnType<typeof discoverVenueImageCandidates>>;
      try {
        discovery = await discover(row);
      } catch (error) {
        const retried = await retryVenueImageDiscovery(db, {
          runId: input.runId,
          inventoryId: row.id,
          error,
          permanent: !isTransientVenueImageProviderError(error),
        });
        return { kind: retried.state, candidatesAdded: 0, providerRequests: 0, providerFailures: 1 };
      }
      const { data, error } = await db.rpc("settle_venue_image_discovery_inventory", {
        p_run_id: input.runId,
        p_inventory_id: row.id,
        p_outcome: discovery.outcome,
        p_candidates: discovery.candidates,
        p_trace: discovery.trace,
        p_provider_request_count: discovery.providerRequests,
        p_provider_request_count_kind: discovery.providerRequestCountKind,
        p_provider_response_bytes: discovery.providerResponseBytes,
        p_provider_failure_count: discovery.providerFailureCount,
      });
      assertRpc(error, "Venue image discovery settlement failed");
      const settled = data as { added?: number; primaryChanged?: boolean; storageObjectsWritten?: number; rightsApproved?: number; publicationChanged?: boolean };
      if (settled.primaryChanged || settled.storageObjectsWritten || settled.rightsApproved || settled.publicationChanged) {
        throw new Error("Venue image discovery Candidate-only postcondition failed");
      }
      return { kind: discovery.outcome, candidatesAdded: Number(settled.added || 0), providerRequests: discovery.providerRequests, providerFailures: discovery.providerFailureCount };
    },
  );
  return results.reduce((summary, result) => {
    if (result.kind === "no_candidate") summary.noCandidate += 1;
    else if (result.kind === "official_research") summary.officialResearch += 1;
    else if (result.kind === "retry") summary.retry += 1;
    else if (result.kind === "permanent_failure") summary.permanentFailure += 1;
    else summary.completed += 1;
    if (result.kind === "completed" && result.providerFailures > 0) summary.partialSuccess += 1;
    summary.candidatesAdded += result.candidatesAdded;
    summary.providerRequests += result.providerRequests;
    summary.providerFailures += result.providerFailures;
    return summary;
  }, { claimed: claimed.length, completed: 0, noCandidate: 0, officialResearch: 0, retry: 0, permanentFailure: 0, partialSuccess: 0, candidatesAdded: 0, providerRequests: 0, providerFailures: 0 });
}

export async function releaseVenueImageDiscoveryClaims(db: SupabaseClient, input: { runId: string; error: unknown }) {
  const { data, error } = await db.rpc("release_venue_image_discovery_claims", {
    p_run_id: input.runId,
    p_error: safeVenueImageOperationalError(input.error, "Venue image discovery interruption"),
  });
  assertRpc(error, "Venue image discovery claim release failed");
  return Number(data || 0);
}
