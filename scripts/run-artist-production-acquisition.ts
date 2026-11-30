#!/usr/bin/env -S npx vite-node
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runArtistInitialAcquisition } from "../src/lib/wikidata/artist-initial-acquisition";
import {
  isRetryableArtistAcquisitionError,
  validateArtistAcquisitionTarget,
  type ArtistAcquisitionPhase,
} from "./lib/artist-acquisition-target";
import { recoverExpiredArtistImport } from "./lib/artist-production-safety";

type ManifestArtist = { rank: number; qid: string };
type Membership = { rank: number; external_id: string; inventory_id: string | null };
type Inventory = {
  id: string;
  external_id: string;
  state: string;
  attempt_count: number;
  linked_artist_id: string | null;
  next_attempt_at: string | null;
  claimed_run_id: string | null;
  lease_expires_at: string | null;
};

const TERMINAL_STATES = new Set(["processed", "review", "invalid"]);

function option(name: string, fallback?: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

async function rows<T>(query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>, context: string) {
  const { data, error } = await query;
  if (error || !data) throw new Error(`${context}: ${error?.message || "missing data"}`);
  return data;
}

async function loadMembership(db: SupabaseClient, manifestId: string, rankMin: number, rankMax: number) {
  const result: Membership[] = [];
  for (let from = rankMin - 1; from < rankMax; from += 500) {
    const to = Math.min(rankMax - 1, from + 499);
    result.push(...await rows<Membership>(db.from("artist_seed_manifest_items")
      .select("rank,external_id,inventory_id")
      .eq("manifest_id", manifestId)
      .gte("rank", rankMin)
      .lte("rank", rankMax)
      .order("rank", { ascending: true })
      .range(from - (rankMin - 1), to - (rankMin - 1)), "Load Artist manifest membership"));
  }
  return result;
}

async function loadInventory(db: SupabaseClient, inventoryIds: string[]) {
  const result = new Map<string, Inventory>();
  for (let offset = 0; offset < inventoryIds.length; offset += 100) {
    const data = await rows<Inventory>(db.from("artist_discovery_inventory")
      .select("id,external_id,state,attempt_count,linked_artist_id,next_attempt_at,claimed_run_id,lease_expires_at")
      .in("id", inventoryIds.slice(offset, offset + 100)), "Load Artist Inventory");
    for (const item of data) result.set(item.id, item);
  }
  return result;
}

function assertMembership(membership: Membership[], artists: ManifestArtist[], rankMin: number, rankMax: number) {
  const expected = artists.slice(rankMin - 1, rankMax);
  if (membership.length !== expected.length
    || membership.some((item, index) => item.rank !== expected[index].rank
      || item.external_id !== expected[index].qid
      || !item.inventory_id)) {
    throw new Error("Persisted Artist membership does not match the approved rank window.");
  }
}

async function sleep(ms: number) {
  await new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function assertBatchIntegrity(
  db: SupabaseClient,
  input: { dataSourceId: string; claimedInventory: Array<{ id: string; externalId: string }> },
) {
  const inventory = await loadInventory(db, input.claimedInventory.map((item) => item.id));
  if (inventory.size !== input.claimedInventory.length) {
    throw new Error("Artist batch integrity verification could not reload every claimed Inventory row.");
  }
  const processed = input.claimedInventory.filter((claimed) => {
    const item = inventory.get(claimed.id);
    if (!item || item.external_id !== claimed.externalId || !TERMINAL_STATES.has(item.state)) {
      throw new Error("Artist batch integrity verification found an unsettled or mismatched Inventory row.");
    }
    if (item.state === "processed" && !item.linked_artist_id) {
      throw new Error("Processed Artist Inventory is missing its Canonical ownership link.");
    }
    if (item.state !== "processed" && item.linked_artist_id) {
      throw new Error("Review or invalid Artist Inventory unexpectedly owns a Canonical link.");
    }
    return item.state === "processed";
  });
  if (!processed.length) return { dbRequests: Math.ceil(input.claimedInventory.length / 100) };

  const sourceRows = await rows<{ external_id: string; artist_id: string | null }>(db.from("source_records")
    .select("external_id,artist_id")
    .eq("data_source_id", input.dataSourceId)
    .in("external_id", processed.map((item) => item.externalId)), "Verify Artist source ownership");
  const sourceByQid = new Map(sourceRows.map((item) => [item.external_id, item.artist_id]));
  for (const claimed of processed) {
    if (sourceByQid.get(claimed.externalId) !== inventory.get(claimed.id)?.linked_artist_id) {
      throw new Error("Artist source and Inventory ownership mismatch after batch settlement.");
    }
  }
  return { dbRequests: Math.ceil(input.claimedInventory.length / 100) + 1 };
}

async function verifyBatchIntegrityWithRetry(
  db: SupabaseClient,
  input: { dataSourceId: string; claimedInventory: Array<{ id: string; externalId: string }> },
) {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await assertBatchIntegrity(db, input);
    } catch (error) {
      lastError = error;
      if (!isRetryableArtistAcquisitionError(error) || attempt === 3) break;
      await sleep(1_000 * attempt);
    }
  }
  throw new Error(`Artist batch integrity verification failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

async function assertNoRunningArtistImport(db: SupabaseClient) {
  const running = await rows<{ id: string }>(db.from("import_runs")
    .select("id")
    .eq("operation_type", "wikidata_artist_initial_acquisition")
    .eq("status", "running")
    .limit(1), "Verify running Artist imports");
  if (running.length) throw new Error("Artist acquisition left a running import after completion.");
}

const prod = process.argv.includes("--prod");
const target = prod ? "prod" : "local";
const phase = option("--phase", "") as ArtistAcquisitionPhase;
const batch = Number(option("--batch", "50"));
const maxConsecutiveFailures = Number(option("--max-consecutive-failures", "3"));
const maxDurationMinutes = Number(option("--max-duration-minutes", "720"));
if (!Number.isInteger(maxConsecutiveFailures) || maxConsecutiveFailures < 1 || maxConsecutiveFailures > 10) {
  throw new Error("--max-consecutive-failures must be from 1 to 10.");
}
if (!Number.isFinite(maxDurationMinutes) || maxDurationMinutes < 1 || maxDurationMinutes > 1_440) {
  throw new Error("--max-duration-minutes must be from 1 to 1440.");
}
const manifestPath = resolve(option("--manifest", "data/artist-acquisition/mvp-artist-seed-manifest.v4.json") as string);
const manifestFile = JSON.parse(await readFile(manifestPath, "utf8")) as {
  scope: string;
  version: string;
  checksum: string;
  artists: ManifestArtist[];
};
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const contract = validateArtistAcquisitionTarget({
  target,
  projectRef: prod ? process.env.MUUZEE_PROD_PROJECT_REF : undefined,
  supabaseUrl,
  phase,
  batch,
  manifest: manifestFile,
});
if (!serviceRole) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required.");
const db = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });

const { data: manifest, error: manifestError } = await db.from("artist_seed_manifests")
  .select("id,data_source_id,scope,version,checksum,item_count")
  .eq("scope", manifestFile.scope)
  .eq("version", manifestFile.version)
  .eq("checksum", manifestFile.checksum)
  .single();
if (manifestError || !manifest || manifest.item_count !== manifestFile.artists.length) {
  throw new Error(`Exact Artist Manifest v4 is not ready: ${manifestError?.message || "count mismatch"}`);
}

const membership = await loadMembership(db, manifest.id, contract.rankMin, contract.rankMax);
assertMembership(membership, manifestFile.artists, contract.rankMin, contract.rankMax);
if (contract.rankMin > 1) {
  const prerequisiteMembership = await loadMembership(db, manifest.id, 1, contract.rankMin - 1);
  assertMembership(prerequisiteMembership, manifestFile.artists, 1, contract.rankMin - 1);
  const prerequisiteInventory = await loadInventory(db, prerequisiteMembership.map((item) => item.inventory_id as string));
  if (prerequisiteMembership.some((item) => !TERMINAL_STATES.has(prerequisiteInventory.get(item.inventory_id as string)?.state || ""))) {
    throw new Error("The preceding Artist acquisition phase is not terminal.");
  }
}

const sentinelRanks = [contract.rankMin - 1, contract.rankMax + 1]
  .filter((rank) => rank >= 1 && rank <= manifest.item_count);
const sentinelMembership = sentinelRanks.length
  ? await rows<Membership>(db.from("artist_seed_manifest_items")
    .select("rank,external_id,inventory_id")
    .eq("manifest_id", manifest.id)
    .in("rank", sentinelRanks), "Load Artist boundary sentinels")
  : [];
const sentinelBefore = await loadInventory(db, sentinelMembership.flatMap((item) => item.inventory_id ? [item.inventory_id] : []));
const staleRecovery = await recoverExpiredArtistImport(db, {
  manifestId: manifest.id,
  version: manifest.version,
  checksum: manifest.checksum,
  rankMin: contract.rankMin,
  rankMax: contract.rankMax,
});

let consecutiveFailures = 0;
let batchCount = 0;
let acquired = 0;
let exactSource = 0;
let review = 0;
let invalid = 0;
let providerRequests = 0;
let providerResponseBytes = 0;
let dbRequests = 0;
let inventoryFullScans = 0;
const processedQids = new Set<string>();
const startedAt = performance.now();
const deadline = startedAt + maxDurationMinutes * 60_000;

async function reconcileWindow() {
  const inventory = await loadInventory(db, membership.map((item) => item.inventory_id as string));
  inventoryFullScans += 1;
  dbRequests += Math.ceil(membership.length / 100);
  const terminal = membership.filter((item) => TERMINAL_STATES.has(inventory.get(item.inventory_id as string)?.state || "")).length;
  const unexpected = membership.map((item) => inventory.get(item.inventory_id as string))
    .filter((item): item is Inventory => {
      if (!item) return false;
      return !TERMINAL_STATES.has(item.state) && !["pending", "processing"].includes(item.state);
    });
  if (unexpected.length) throw new Error("Artist acquisition found an unexpected non-terminal Inventory state.");
  const activeProcessing = membership.map((item) => inventory.get(item.inventory_id as string))
    .filter((item): item is Inventory => item?.state === "processing" && Boolean(item.lease_expires_at) && Date.parse(item.lease_expires_at as string) > Date.now());
  const pending = membership.map((item) => inventory.get(item.inventory_id as string))
    .filter((item): item is Inventory => item?.state === "pending");
  const nextEligibleAt = pending.reduce<number | null>((earliest, item) => {
    const parsed = item.next_attempt_at ? Date.parse(item.next_attempt_at) : Date.now();
    if (!Number.isFinite(parsed)) throw new Error("Artist Inventory contains an invalid retry timestamp.");
    return earliest == null || parsed < earliest ? parsed : earliest;
  }, null);
  return { terminal, pending, activeProcessing, nextEligibleAt };
}

let progress = await reconcileWindow();

while (true) {
  if (progress.terminal === membership.length) break;
  if (performance.now() >= deadline) {
    throw new Error(`Artist acquisition exceeded the finite ${maxDurationMinutes}-minute execution budget.`);
  }
  if (progress.activeProcessing.length) {
    throw new Error("Artist acquisition found a fresh active lease inside the approved rank window.");
  }
  if (progress.nextEligibleAt != null && progress.nextEligibleAt > Date.now()) {
    await sleep(Math.min(60_000, Math.max(1_000, progress.nextEligibleAt - Date.now()), Math.max(1_000, deadline - performance.now())));
    progress = await reconcileWindow();
    continue;
  }

  try {
    const result = await runArtistInitialAcquisition(db, {
      manifestId: manifest.id,
      manifestVersion: manifest.version,
      manifestChecksum: manifest.checksum,
      manifestRankMin: contract.rankMin,
      manifestRankMax: contract.rankMax,
      limit: contract.batch,
    });
    dbRequests += result.dbRequests;
    providerRequests += result.providerRequests;
    providerResponseBytes += result.providerResponseBytes;
    if (result.claimed === 0) {
      progress = await reconcileWindow();
      if (progress.terminal === membership.length) break;
      if (progress.nextEligibleAt != null && progress.nextEligibleAt > Date.now()) continue;
      throw new Error("Artist acquisition made no progress inside a non-terminal eligible rank window.");
    }
    for (const item of result.claimedInventory) {
      if (processedQids.has(item.externalId)) throw new Error("Artist acquisition claimed one QID more than once in a single phase execution.");
      processedQids.add(item.externalId);
    }
    const integrity = await verifyBatchIntegrityWithRetry(db, {
      dataSourceId: manifest.data_source_id,
      claimedInventory: result.claimedInventory,
    });
    dbRequests += integrity.dbRequests;
    batchCount += 1;
    acquired += result.created;
    exactSource += result.exactSource;
    review += result.review;
    invalid += result.invalid;
    progress.terminal += result.claimed;
    progress.pending = [];
    progress.nextEligibleAt = null;
    consecutiveFailures = 0;
    console.log(JSON.stringify({
      event: "artist-acquisition-batch",
      phase: contract.phase,
      batch: batchCount,
      claimed: result.claimed,
      created: result.created,
      exactSource: result.exactSource,
      review: result.review,
      invalid: result.invalid,
      terminal: progress.terminal,
      target: membership.length,
      durationMs: Math.round(performance.now() - startedAt),
    }));
  } catch (error) {
    progress = await reconcileWindow();
    if (!isRetryableArtistAcquisitionError(error)) throw error;
    consecutiveFailures += 1;
    if (consecutiveFailures >= maxConsecutiveFailures) throw error;
    await sleep(Math.min(60_000, Math.max(1_000, deadline - performance.now())));
  }
}

progress = await reconcileWindow();
if (progress.terminal !== membership.length) {
  throw new Error("Artist acquisition phase did not reach a fully terminal state.");
}

const sentinelAfter = await loadInventory(db, sentinelMembership.flatMap((item) => item.inventory_id ? [item.inventory_id] : []));
for (const item of sentinelMembership) {
  if (!item.inventory_id) continue;
  const before = sentinelBefore.get(item.inventory_id);
  const after = sentinelAfter.get(item.inventory_id);
  if (!before || !after || before.state !== after.state || before.attempt_count !== after.attempt_count
    || before.linked_artist_id !== after.linked_artist_id) {
    throw new Error("Artist acquisition changed Inventory outside the approved rank window.");
  }
}
await assertNoRunningArtistImport(db);

console.log(JSON.stringify({
  target: prod ? "approved-production" : "local",
  phase: contract.phase,
  manifestScope: manifest.scope,
  manifestVersion: manifest.version,
  manifestChecksum: manifest.checksum,
  rankMin: contract.rankMin,
  rankMax: contract.rankMax,
  targetUniqueQids: membership.length,
  batchLimit: contract.batch,
  batchCount,
  created: acquired,
  exactSource,
  review,
  invalid,
  terminal: membership.length,
  outOfBoundSentinelsChanged: false,
  durationMs: Math.round(performance.now() - startedAt),
  maxDurationMinutes,
  uniqueQidsProcessedThisExecution: processedQids.size,
  providerRequests,
  providerResponseBytes,
  dbRequests,
  inventoryFullScans,
  staleRunRecovered: staleRecovery.recovered,
  staleClaimsReleased: staleRecovery.releasedClaims,
  imageDiscoveryExecuted: false,
}));
