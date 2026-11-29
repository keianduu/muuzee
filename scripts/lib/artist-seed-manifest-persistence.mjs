import { createHash } from "node:crypto";

export const APPROVED_ARTIST_STG_PROJECT_REF = "steibqgeoqcsfsafaqcv";
export const APPROVED_ARTIST_PROD_PROJECT_REF = "lqinmolonctddovltujy";
export const ARTIST_MANIFEST_OPERATION = "artist_seed_manifest_generation";
export const ARTIST_MANIFEST_PERSISTENCE_MAX = 5_000;
export const ARTIST_MANIFEST_STAGE_BATCH_SIZE = 50;

export function manifestChecksum(manifest) {
  const payload = { ...manifest };
  delete payload.checksum;
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function validateArtistManifest(manifest) {
  if (!manifest || !Array.isArray(manifest.artists) || manifest.artists.length < 1 || manifest.artists.length > ARTIST_MANIFEST_PERSISTENCE_MAX) {
    throw new Error(`Artist manifest must contain 1 to ${ARTIST_MANIFEST_PERSISTENCE_MAX} artists.`);
  }
  if (manifestChecksum(manifest) !== manifest.checksum) throw new Error("Artist manifest checksum mismatch.");
  const qids = manifest.artists.map((artist) => artist.qid).filter(Boolean);
  if (new Set(qids).size !== qids.length) throw new Error("Artist manifest contains duplicate QIDs.");
  const validEligibility = (artist) => {
    if ((manifest.schemaVersion || 1) < 3) return artist.verifiedExhibitionCount >= 2;
    if (artist.primarySelectionCategory === "exhibition") return artist.verifiedExhibitionCount >= 2;
    if (artist.primarySelectionCategory === "must_have") {
      return (artist.collectionEvidence?.length || 0) > 0 || (artist.significanceEvidence?.length || 0) > 0;
    }
    if (artist.primarySelectionCategory === "discovery") {
      return artist.verifiedExhibitionCount >= 1
        || (artist.collectionEvidence?.length || 0) > 0
        || (artist.significanceEvidence?.length || 0) > 0;
    }
    return false;
  };
  if (manifest.artists.some((artist, index) => artist.rank !== index + 1 || !/^Q\d+$/.test(artist.qid || "") || !validEligibility(artist))) {
    throw new Error("Artist manifest rank, identity, or selection eligibility is invalid.");
  }
  return manifest;
}

export function validateArtistManifestTarget(input) {
  const api = new URL(input.supabaseUrl);
  const target = input.target ?? (input.stg ? "stg" : "local");
  if (target === "stg") {
    if (input.projectRef !== APPROVED_ARTIST_STG_PROJECT_REF) throw new Error("STG project ref is not the approved Artist canary target.");
    if (api.protocol !== "https:" || api.hostname !== `${APPROVED_ARTIST_STG_PROJECT_REF}.supabase.co`) {
      throw new Error("Supabase URL does not identify the approved Artist STG target.");
    }
  } else if (target === "prod") {
    if (input.projectRef !== APPROVED_ARTIST_PROD_PROJECT_REF) throw new Error("Production project ref is not the approved Artist acquisition target.");
    if (api.protocol !== "https:" || api.hostname !== `${APPROVED_ARTIST_PROD_PROJECT_REF}.supabase.co`) {
      throw new Error("Supabase URL does not identify the approved Artist Production target.");
    }
  } else if (target !== "local" || !/^(127\.0\.0\.1|localhost)$/.test(api.hostname)) {
    throw new Error("Remote Artist manifest persistence requires an explicit approved target.");
  }
  return api;
}

async function must(promise, fallback) {
  const { data, error } = await promise;
  if (error) throw error;
  if (data == null) throw new Error(fallback);
  return data;
}

export async function persistArtistManifest(db, manifest, options = {}) {
  const startedAt = performance.now();
  const { data: source, error: sourceError } = await db.from("data_sources").select("id").eq("key", "wikidata").single();
  if (sourceError || !source) throw sourceError || new Error("Wikidata data source is missing.");

  const contract = { scope: manifest.scope, version: manifest.version, checksum: manifest.checksum };
  let run = null;
  if (options.resumeRunId) {
    run = await must(
      db.from("import_runs")
        .select("id,data_source_id,status,operation_type,requested_count,metrics")
        .eq("id", options.resumeRunId)
        .single(),
      "Artist manifest generation resume run is missing.",
    );
  } else {
    const resumable = await must(
      db.from("import_runs")
        .select("id,data_source_id,status,operation_type,requested_count,metrics")
        .eq("data_source_id", source.id)
        .eq("operation_type", ARTIST_MANIFEST_OPERATION)
        .eq("status", "running")
        .contains("metrics", contract)
        .order("started_at", { ascending: false })
        .limit(2),
      "Artist manifest generation resume lookup failed.",
    );
    if (resumable.length > 1) throw new Error("Multiple resumable Artist manifest runs exist.");
    run = resumable[0] ?? null;
  }
  if (run && (run.data_source_id !== source.id
    || run.status !== "running"
    || run.operation_type !== ARTIST_MANIFEST_OPERATION
    || run.requested_count !== manifest.artists.length
    || run.metrics?.scope !== contract.scope
    || run.metrics?.version !== contract.version
    || run.metrics?.checksum !== contract.checksum)) {
    throw new Error("Artist manifest generation resume contract mismatch.");
  }
  if (!run) {
    run = await must(
      db.from("import_runs").insert({
        data_source_id: source.id,
        operation_type: ARTIST_MANIFEST_OPERATION,
        status: "running",
        requested_count: manifest.artists.length,
        metrics: contract,
      }).select("id,data_source_id,status,operation_type,requested_count,metrics").single(),
      "Artist manifest generation run creation failed.",
    );
  }

  const stagingStartedAt = performance.now();
  let stageBatches = 0;
  for (let offset = 0; offset < manifest.artists.length; offset += ARTIST_MANIFEST_STAGE_BATCH_SIZE) {
    await must(db.rpc("stage_artist_seed_manifest_items", {
      p_generation_id: run.id,
      p_items: manifest.artists.slice(offset, offset + ARTIST_MANIFEST_STAGE_BATCH_SIZE),
    }), "Artist manifest staging failed.");
    stageBatches += 1;
  }

  const stagingDurationMs = Math.round(performance.now() - stagingStartedAt);
  const finalizationStartedAt = performance.now();
  const data = await must(db.rpc("finalize_artist_seed_manifest", {
    p_generation_id: run.id,
    p_metadata: { criteria: manifest.criteria, ranking: manifest.ranking, sources: manifest.sources, counts: manifest.counts },
  }), "Artist manifest finalization failed.");
  return {
    runId: run.id,
    ...data,
    stageBatches,
    stagingDurationMs,
    finalizationDurationMs: Math.round(performance.now() - finalizationStartedAt),
    durationMs: Math.round(performance.now() - startedAt),
  };
}
