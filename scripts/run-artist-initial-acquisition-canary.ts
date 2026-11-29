#!/usr/bin/env -S npx vite-node
import { createClient } from "@supabase/supabase-js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runArtistInitialAcquisition } from "../src/lib/wikidata/artist-initial-acquisition";
import { validateArtistCanaryTarget } from "./lib/artist-canary-target";

function option(name: string, fallback: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const stg = process.argv.includes("--stg");
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const { count, batch, maxManifestRank } = validateArtistCanaryTarget({
  stg,
  projectRef: process.env.MUUZEE_STG_PROJECT_REF,
  supabaseUrl,
  count: Number(option("--count", "50")),
  batch: Number(option("--batch", "50")),
  maxManifestRank: Number(option("--max-rank", stg ? "50" : "")) || undefined,
});
if (!serviceRole) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required.");
const db = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
const manifestPath = resolve(option("--manifest", "data/artist-acquisition/mvp-artist-seed-manifest.v2.json"));
const manifestFile = JSON.parse(await readFile(manifestPath, "utf8")) as {
  scope: string;
  version: string;
  checksum: string;
  artists: Array<{ rank: number; qid: string }>;
};
const rankBoundary = maxManifestRank ?? count;
const targetArtists = manifestFile.artists.filter((artist) => artist.rank <= rankBoundary);
if (targetArtists.length !== rankBoundary
  || targetArtists.some((artist, index) => artist.rank !== index + 1)
  || new Set(targetArtists.map((artist) => artist.qid)).size !== targetArtists.length) {
  throw new Error("Artist canary manifest rank boundary is not contiguous and unique.");
}
const { data: manifest, error: manifestError } = await db
  .from("artist_seed_manifests")
  .select("id,scope,version,checksum,item_count")
  .eq("scope", manifestFile.scope)
  .eq("version", manifestFile.version)
  .eq("checksum", manifestFile.checksum)
  .single();
if (manifestError || !manifest) throw manifestError || new Error("Exact Artist manifest has not been persisted.");
if (manifest.item_count !== manifestFile.artists.length || rankBoundary > manifest.item_count) {
  throw new Error("Persisted Artist manifest count does not match the canary file.");
}

const { data: membership, error: membershipError } = await db
  .from("artist_seed_manifest_items")
  .select("rank,external_id,inventory_id")
  .eq("manifest_id", manifest.id)
  .lte("rank", rankBoundary + 1)
  .order("rank", { ascending: true });
if (membershipError || !membership) throw membershipError || new Error("Artist canary membership lookup failed.");
const boundedMembership = membership.filter((item) => item.rank <= rankBoundary);
if (boundedMembership.length !== targetArtists.length
  || boundedMembership.some((item, index) => item.rank !== targetArtists[index].rank
    || item.external_id !== targetArtists[index].qid
    || !item.inventory_id)) {
  throw new Error("Persisted Artist membership does not match the fixed canary QID set.");
}
const inventoryIds = membership.flatMap((item) => item.inventory_id ? [item.inventory_id] : []);
const loadInventory = async () => {
  const { data, error } = await db
    .from("artist_discovery_inventory")
    .select("id,external_id,state,attempt_count,linked_artist_id")
    .in("id", inventoryIds);
  if (error || !data) throw error || new Error("Artist canary Inventory lookup failed.");
  return new Map(data.map((item) => [item.id, item]));
};
const beforeById = await loadInventory();
const beforeTarget = boundedMembership.map((item) => beforeById.get(item.inventory_id as string));
if (beforeTarget.some((item) => !item || item.state === "processing")) {
  throw new Error("Artist canary target contains missing or active processing Inventory.");
}
const terminalStates = new Set(["processed", "review", "invalid"]);
const preexistingTerminal = beforeTarget.filter((item) => item && terminalStates.has(item.state)).length;
const pendingBefore = beforeTarget.filter((item) => item?.state === "pending").length;
const retryEligibleBefore = beforeTarget.filter((item) => item?.state === "pending" && item.attempt_count > 0).length;
const outsideSentinel = membership.find((item) => item.rank === rankBoundary + 1);
const outsideBefore = outsideSentinel?.inventory_id ? beforeById.get(outsideSentinel.inventory_id) : null;
const started = performance.now();
const result = await runArtistInitialAcquisition(db, {
  manifestId: manifest.id,
  manifestVersion: manifest.version,
  manifestChecksum: manifest.checksum,
  manifestRankMax: rankBoundary,
  limit: Math.min(batch, count),
});
const afterById = await loadInventory();
const afterTarget = boundedMembership.map((item) => afterById.get(item.inventory_id as string));
const cumulativeTerminal = afterTarget.filter((item) => item && terminalStates.has(item.state)).length;
const outsideAfter = outsideSentinel?.inventory_id ? afterById.get(outsideSentinel.inventory_id) : null;
if (outsideBefore && outsideAfter
  && (outsideBefore.state !== outsideAfter.state || outsideBefore.attempt_count !== outsideAfter.attempt_count)) {
  throw new Error("Artist canary changed Inventory outside the approved rank boundary.");
}
console.log(JSON.stringify({
  target: stg ? "approved-stg" : "local",
  manifestScope: manifest.scope,
  manifestVersion: manifest.version,
  manifestChecksum: manifest.checksum,
  maxManifestRank: rankBoundary,
  targetUniqueQids: targetArtists.length,
  requested: count,
  batch,
  preexistingTerminal,
  pendingBefore,
  retryEligibleBefore,
  claimed: result.claimed,
  created: result.created,
  exactSource: result.exactSource,
  review: result.review,
  invalid: result.invalid,
  cumulativeTerminal,
  outOfBoundSentinelChanged: false,
  durationMs: Math.round(performance.now() - started),
  imageDiscoveryExecuted: false,
}));
