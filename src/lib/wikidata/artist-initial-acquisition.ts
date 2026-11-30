import type { SupabaseClient } from "@supabase/supabase-js";
import { consumeArtistDiscoveryInventoryBatch } from "./artist-discovery-inventory";
import type { ArtistManifestContract } from "./artist-discovery-inventory";

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return fallback;
}

export async function runArtistInitialAcquisition(
  db: SupabaseClient,
  input: ArtistManifestContract & { limit?: number },
) {
  const limit = Math.max(1, Math.min(50, Math.floor(input.limit ?? 50)));
  const manifestRankMin = input.manifestRankMin == null
    ? 1
    : Math.floor(input.manifestRankMin);
  const manifestRankMax = input.manifestRankMax == null
    ? null
    : Math.floor(input.manifestRankMax);
  if (!/^[0-9a-f]{64}$/.test(input.manifestChecksum) || !input.manifestVersion.trim()) {
    throw new Error("Artist manifest contract is invalid");
  }
  if (!Number.isInteger(manifestRankMin) || manifestRankMin < 1
    || manifestRankMax == null
    || !Number.isInteger(manifestRankMax)
    || manifestRankMax < manifestRankMin) {
    throw new Error("Artist manifest rank window is invalid");
  }
  const { data: manifest, error: manifestError } = await db
    .from("artist_seed_manifests")
    .select("id,data_source_id,version,checksum")
    .eq("id", input.manifestId)
    .eq("version", input.manifestVersion)
    .eq("checksum", input.manifestChecksum)
    .single();
  if (manifestError || !manifest) throw manifestError || new Error("Artist seed manifest is missing");

  const { data: run, error: runError } = await db
    .from("import_runs")
    .insert({
      data_source_id: manifest.data_source_id,
      operation_type: "wikidata_artist_initial_acquisition",
      status: "running",
      requested_count: limit,
      metrics: {
        mode: "manifest_inventory",
        manifestId: manifest.id,
        manifestVersion: manifest.version,
        manifestChecksum: manifest.checksum,
        manifestRankMin,
        manifestRankMax,
        imageDiscoveryExecuted: false,
      },
    })
    .select("id")
    .single();
  if (runError || !run) throw runError || new Error("Artist acquisition run creation failed");

  try {
    const result = await consumeArtistDiscoveryInventoryBatch(db, {
      manifest: {
        manifestId: manifest.id,
        manifestVersion: manifest.version,
        manifestChecksum: manifest.checksum,
        manifestRankMin,
        manifestRankMax,
      },
      runId: run.id,
      limit,
    });
    const metrics = {
      manifestId: manifest.id,
      manifestVersion: manifest.version,
      manifestChecksum: manifest.checksum,
      manifestRankMin,
      manifestRankMax,
      claimed: result.claimed,
      created: result.settled?.created ?? 0,
      exactSource: result.settled?.exactSource ?? 0,
      review: result.settled?.review ?? 0,
      invalid: result.settled?.invalid ?? 0,
      providerRequests: result.providerRequests,
      providerResponseBytes: result.providerResponseBytes,
      dbRequests: result.dbRequests + 3,
      imageDiscoveryExecuted: false,
    };
    const { error } = await db.from("import_runs").update({
      status: "completed",
      fetched_count: result.claimed,
      created_count: metrics.created,
      skipped_count: metrics.exactSource + metrics.review,
      error_count: metrics.invalid,
      metrics,
      finished_at: new Date().toISOString(),
    }).eq("id", run.id);
    if (error) throw error;
    return { runId: run.id, claimedInventory: result.claimedInventory, ...metrics };
  } catch (error) {
    const failureMessage = errorMessage(error, "Artist acquisition failed").slice(0, 500);
    const { error: finalizationError } = await db.from("import_runs").update({
      status: "failed",
      error_count: 1,
      errors: [{ message: failureMessage }],
      finished_at: new Date().toISOString(),
    }).eq("id", run.id);
    if (finalizationError) {
      const finalizationMessage = errorMessage(finalizationError, "unknown finalization error");
      throw new Error(`${failureMessage}; import run finalization failed: ${finalizationMessage.slice(0, 500)}`);
    }
    throw error;
  }
}
