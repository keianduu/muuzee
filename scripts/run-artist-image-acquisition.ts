#!/usr/bin/env -S npx vite-node
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  ARTIST_IMAGE_DISCOVERY_BATCH_LIMIT,
  ARTIST_IMAGE_DISCOVERY_CONCURRENCY,
  bootstrapArtistImageDiscoveryInventory,
  consumeArtistImageDiscoveryBatch,
  createArtistImageDiscoveryRun,
  recoverExpiredArtistImageDiscoveryRun,
  releaseArtistImageDiscoveryClaims,
} from "../src/lib/wikidata/artist-image-acquisition";
import {
  APPROVED_ARTIST_PRODUCTION_REF,
  ARTIST_MANIFEST_V4,
  artistManifestChecksum,
} from "./lib/artist-acquisition-target";

type ManifestFile = {
  scope: string;
  version: string;
  checksum: string;
  artists: Array<{ rank: number; qid: string }>;
};

function option(name: string, fallback: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function boundedInteger(name: string, fallback: number, min: number, max: number) {
  const value = Number(option(name, String(fallback)));
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  }
  return value;
}

function validateTarget(target: "local" | "prod", supabaseUrl: string) {
  const url = new URL(supabaseUrl);
  if (target === "prod") {
    if (process.env.MUUZEE_PROD_PROJECT_REF !== APPROVED_ARTIST_PRODUCTION_REF
      || url.protocol !== "https:"
      || url.hostname !== `${APPROVED_ARTIST_PRODUCTION_REF}.supabase.co`) {
      throw new Error("Artist image acquisition target is not the approved Production project.");
    }
    return;
  }
  if (url.protocol !== "http:" || !/^(127\.0\.0\.1|localhost)$/.test(url.hostname)) {
    throw new Error("LOCAL Artist image acquisition requires a LOCAL Supabase URL.");
  }
}

function validateManifest(manifest: ManifestFile) {
  if (manifest.scope !== ARTIST_MANIFEST_V4.scope
    || manifest.version !== ARTIST_MANIFEST_V4.version
    || manifest.checksum !== ARTIST_MANIFEST_V4.checksum
    || artistManifestChecksum(manifest) !== ARTIST_MANIFEST_V4.checksum
    || manifest.artists.length !== ARTIST_MANIFEST_V4.count
    || manifest.artists.some((artist, index) => artist.rank !== index + 1 || !/^Q\d+$/.test(artist.qid))
    || new Set(manifest.artists.map((artist) => artist.qid)).size !== ARTIST_MANIFEST_V4.count) {
    throw new Error("Artist image acquisition requires the approved immutable Manifest v4 contract.");
  }
}

async function countState(
  db: SupabaseClient,
  manifestId: string,
  rankMin: number,
  rankMax: number,
  state?: string,
) {
  let query = db.from("artist_image_discovery_inventory")
    .select("id", { count: "exact", head: true })
    .eq("manifest_id", manifestId)
    .gte("manifest_rank", rankMin)
    .lte("manifest_rank", rankMax);
  if (state) query = query.eq("state", state);
  const { count, error } = await query;
  if (error) throw new Error(`Artist image reconciliation failed: ${error.message}`);
  return count || 0;
}

async function earliestRetry(db: SupabaseClient, manifestId: string, rankMin: number, rankMax: number) {
  const { data, error } = await db.from("artist_image_discovery_inventory")
    .select("next_attempt_at")
    .eq("manifest_id", manifestId)
    .eq("state", "retry")
    .gte("manifest_rank", rankMin)
    .lte("manifest_rank", rankMax)
    .order("next_attempt_at", { ascending: true })
    .limit(1);
  if (error) throw new Error(`Artist image retry reconciliation failed: ${error.message}`);
  return data?.[0]?.next_attempt_at ? Date.parse(data[0].next_attempt_at) : null;
}

const prod = process.argv.includes("--prod");
const target = prod ? "prod" : "local";
const rankMin = boundedInteger("--rank-min", 1, 1, ARTIST_MANIFEST_V4.count);
const rankMax = boundedInteger("--rank-max", ARTIST_MANIFEST_V4.count, rankMin, ARTIST_MANIFEST_V4.count);
const batch = boundedInteger("--batch", ARTIST_IMAGE_DISCOVERY_BATCH_LIMIT, 1, 50);
const concurrency = boundedInteger("--concurrency", ARTIST_IMAGE_DISCOVERY_CONCURRENCY, 1, 5);
const maxDurationMinutes = boundedInteger("--max-duration-minutes", 720, 1, 1_440);
const manifestPath = resolve(option("--manifest", "data/artist-acquisition/mvp-artist-seed-manifest.v4.json"));
const manifestFile = JSON.parse(await readFile(manifestPath, "utf8")) as ManifestFile;
validateManifest(manifestFile);

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
if (!supabaseUrl || !serviceRole) throw new Error("Supabase URL and service role are required.");
validateTarget(target, supabaseUrl);
const db = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });

const { data: manifest, error: manifestError } = await db.from("artist_seed_manifests")
  .select("id,data_source_id,scope,version,checksum,item_count")
  .eq("scope", manifestFile.scope)
  .eq("version", manifestFile.version)
  .eq("checksum", manifestFile.checksum)
  .single();
if (manifestError || !manifest || manifest.item_count !== ARTIST_MANIFEST_V4.count) {
  throw new Error(`Exact Artist Manifest v4 is not ready: ${manifestError?.message || "count mismatch"}`);
}

const contract = {
  manifestId: manifest.id,
  manifestVersion: manifest.version,
  manifestChecksum: manifest.checksum,
};
const bootstrap = await bootstrapArtistImageDiscoveryInventory(db, contract);
const staleRecovery = await recoverExpiredArtistImageDiscoveryRun(db, {
  ...contract,
  rankMin,
  rankMax,
});
const runId = await createArtistImageDiscoveryRun(db, {
  ...contract,
  dataSourceId: manifest.data_source_id,
  rankMin,
  rankMax,
});
const started = performance.now();
const deadline = started + maxDurationMinutes * 60_000;
const totals = {
  batches: 0, claimed: 0, completed: 0, noCandidate: 0, retry: 0,
  permanentFailure: 0, candidatesAdded: 0, providerRequests: 0,
  providerResponseBytes: 0, providerFailureAttempts: 0,
  primaryChanged: 0, storageObjectsWritten: 0, rightsApproved: 0,
  dbRequests: 2,
};

try {
  while (performance.now() < deadline) {
    const batchResult = await consumeArtistImageDiscoveryBatch(db, {
      ...contract, runId, rankMin, rankMax, limit: batch, concurrency,
    });
    totals.batches += Number(batchResult.claimed > 0);
    for (const key of Object.keys(batchResult) as Array<keyof typeof batchResult>) {
      if (key !== "claimed" || batchResult.claimed > 0) totals[key] += batchResult[key];
    }
    if (batchResult.claimed > 0) continue;

    const processing = await countState(db, manifest.id, rankMin, rankMax, "processing");
    const pending = await countState(db, manifest.id, rankMin, rankMax, "pending");
    const retry = await countState(db, manifest.id, rankMin, rankMax, "retry");
    totals.dbRequests += 3;
    if (processing) throw new Error("Artist image acquisition found a foreign or fresh active lease.");
    if (!pending && !retry) break;
    const nextRetry = await earliestRetry(db, manifest.id, rankMin, rankMax);
    totals.dbRequests += 1;
    if (!pending && nextRetry && nextRetry > Date.now()) {
      await new Promise((resolveSleep) => setTimeout(resolveSleep, Math.min(60_000, nextRetry - Date.now())));
      continue;
    }
    throw new Error("Artist image acquisition made no progress inside an eligible rank window.");
  }
  if (performance.now() >= deadline) throw new Error("Artist image acquisition exceeded its finite runtime budget.");

  const total = await countState(db, manifest.id, rankMin, rankMax);
  const completed = await countState(db, manifest.id, rankMin, rankMax, "completed");
  const noCandidate = await countState(db, manifest.id, rankMin, rankMax, "no_candidate");
  const permanentFailure = await countState(db, manifest.id, rankMin, rankMax, "permanent_failure");
  totals.dbRequests += 4;
  const terminal = completed + noCandidate + permanentFailure;
  if (terminal !== total || totals.primaryChanged || totals.storageObjectsWritten || totals.rightsApproved) {
    throw new Error("Artist image acquisition terminal or no-side-effect reconciliation failed.");
  }
  const durationMs = Math.round(performance.now() - started);
  const metrics = {
    ...totals,
    providerMetricsComplete: totals.providerFailureAttempts === 0,
    total,
    terminal,
    durationMs,
    rankMin,
    rankMax,
  };
  const { error: completeError } = await db.from("import_runs").update({
    status: permanentFailure ? "partial" : "completed",
    finished_at: new Date().toISOString(),
    metrics: {
      manifestId: manifest.id, manifestVersion: manifest.version,
      manifestChecksum: manifest.checksum, manifestRankMin: rankMin, manifestRankMax: rankMax,
      candidatePersistenceOnly: true, primaryMutation: false, storageMutation: false,
      rightsApproval: false, ...metrics,
    },
  }).eq("id", runId).eq("status", "running").select("id").single();
  if (completeError) throw new Error(`Artist image discovery run completion failed: ${completeError.message}`);
  console.log(JSON.stringify({
    target: prod ? "approved-production" : "local", runId,
    manifestVersion: manifest.version, manifestChecksum: manifest.checksum,
    bootstrap, staleRecovery, ...metrics,
  }));
} catch (error) {
  const message = (error instanceof Error ? error.message : "Artist image discovery failed")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 500);
  let cleanupFailure: unknown;
  try {
    await releaseArtistImageDiscoveryClaims(db, { runId, error });
    const { error: failError } = await db.from("import_runs").update({
      status: "failed",
      finished_at: new Date().toISOString(),
      error_count: 1,
      errors: [{ message }],
    }).eq("id", runId).eq("status", "running").select("id").single();
    if (failError) throw new Error(`Artist image discovery run failure closeout failed: ${failError.message}`);
  } catch (cleanupError) {
    cleanupFailure = cleanupError;
  }
  if (cleanupFailure) {
    throw new AggregateError([error, cleanupFailure], "Artist image discovery failed and cleanup did not complete");
  }
  throw error;
}
