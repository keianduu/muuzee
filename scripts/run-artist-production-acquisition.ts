#!/usr/bin/env -S npx vite-node
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runArtistInitialAcquisition } from "../src/lib/wikidata/artist-initial-acquisition";
import {
  validateArtistAcquisitionTarget,
  type ArtistAcquisitionPhase,
} from "./lib/artist-acquisition-target";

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

async function recoverExpiredArtistImport(db: SupabaseClient) {
  const running = await rows<{ id: string; started_at: string }>(db.from("import_runs")
    .select("id,started_at")
    .eq("operation_type", "wikidata_artist_initial_acquisition")
    .eq("status", "running")
    .limit(2), "Check running Artist imports");
  if (running.length > 1) throw new Error("Multiple running Artist acquisitions violate the execution contract.");
  if (!running.length) return { recovered: false, releasedClaims: 0 };

  const { data, error } = await db.rpc("recover_stale_artist_initial_acquisition_run", {
    p_run_id: running[0].id,
  });
  if (error) {
    throw new Error(`Another Artist initial acquisition run is active or not safely recoverable: ${error.message}`);
  }
  const recovery = data as { releasedClaims?: number } | null;
  return { recovered: true, releasedClaims: Number(recovery?.releasedClaims || 0) };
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
if (!Number.isInteger(maxConsecutiveFailures) || maxConsecutiveFailures < 1 || maxConsecutiveFailures > 10) {
  throw new Error("--max-consecutive-failures must be from 1 to 10.");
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

const staleRecovery = await recoverExpiredArtistImport(db);
const { data: manifest, error: manifestError } = await db.from("artist_seed_manifests")
  .select("id,scope,version,checksum,item_count")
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

let consecutiveFailures = 0;
let batchCount = 0;
let acquired = 0;
let exactSource = 0;
let review = 0;
let invalid = 0;
const startedAt = performance.now();

while (true) {
  const inventory = await loadInventory(db, membership.map((item) => item.inventory_id as string));
  const terminal = membership.filter((item) => TERMINAL_STATES.has(inventory.get(item.inventory_id as string)?.state || "")).length;
  if (terminal === membership.length) break;
  const pending = membership.map((item) => inventory.get(item.inventory_id as string))
    .filter((item): item is Inventory => item?.state === "pending");
  const nextEligibleAt = pending.reduce<number | null>((earliest, item) => {
    const value = item.next_attempt_at ? Date.parse(item.next_attempt_at) : Date.now();
    return earliest == null || value < earliest ? value : earliest;
  }, null);
  if (nextEligibleAt != null && nextEligibleAt > Date.now()) {
    await sleep(Math.min(60_000, Math.max(1_000, nextEligibleAt - Date.now())));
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
    if (result.claimed === 0) throw new Error("Artist acquisition made no progress inside a non-terminal rank window.");
    batchCount += 1;
    acquired += result.created;
    exactSource += result.exactSource;
    review += result.review;
    invalid += result.invalid;
    consecutiveFailures = 0;
  } catch (error) {
    consecutiveFailures += 1;
    if (consecutiveFailures >= maxConsecutiveFailures) throw error;
    await sleep(60_000);
  }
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
  staleRunRecovered: staleRecovery.recovered,
  staleClaimsReleased: staleRecovery.releasedClaims,
  imageDiscoveryExecuted: false,
}));
