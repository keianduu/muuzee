import { createHash } from "node:crypto";

export const WORK_SCOPE_NAME = "production-apj-work-foundation";
export const WORK_SCOPE_VERSION = "2026-11-30.1";
export const WORK_SCOPE_CANDIDATE_CAP = 5;
export const WORK_SCOPE_EXPECTED_PRODUCTION_COUNT = 687;

export function workScopeChecksum(scope) {
  const payload = { ...scope };
  delete payload.checksum;
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function buildWorkAcquisitionScope({ manifest, membership, inventoryById, expectedCount }) {
  const manifestByQid = new Map(manifest.artists.map((artist) => [artist.qid, artist]));
  const selected = membership.flatMap((member) => {
    const artist = manifestByQid.get(member.external_id);
    const inventory = member.inventory_id ? inventoryById.get(member.inventory_id) : null;
    const apjArtistId = artist?.identifiers?.apj;
    if (!artist || !apjArtistId || inventory?.state !== "processed" || !inventory.linked_artist_id) return [];
    return [{
      parentManifestRank: member.rank,
      artistId: inventory.linked_artist_id,
      artistQid: member.external_id,
      apjArtistId,
    }];
  }).sort((left, right) => left.parentManifestRank - right.parentManifestRank)
    .map((item, index) => ({ rank: index + 1, ...item }));

  if (expectedCount != null && selected.length !== expectedCount) {
    throw new Error(`Work acquisition scope expected ${expectedCount} exact processed APJ Artists, found ${selected.length}.`);
  }
  if (!selected.length
    || new Set(selected.map((item) => item.artistId)).size !== selected.length
    || new Set(selected.map((item) => item.artistQid)).size !== selected.length
    || new Set(selected.map((item) => item.apjArtistId)).size !== selected.length) {
    throw new Error("Work acquisition scope membership is empty or not unique.");
  }
  const scope = {
    scopeName: WORK_SCOPE_NAME,
    version: WORK_SCOPE_VERSION,
    sourceKey: "apj_shuzo",
    candidateCap: WORK_SCOPE_CANDIDATE_CAP,
    parentManifest: {
      scope: manifest.scope,
      version: manifest.version,
      checksum: manifest.checksum,
    },
    itemCount: selected.length,
    items: selected,
  };
  return { ...scope, checksum: workScopeChecksum(scope) };
}

export function publicWorkScopeSummary(scope) {
  return {
    scopeName: scope.scopeName,
    version: scope.version,
    sourceKey: scope.sourceKey,
    candidateCap: scope.candidateCap,
    parentManifest: scope.parentManifest,
    itemCount: scope.itemCount,
    checksum: scope.checksum,
    firstParentManifestRank: scope.items[0]?.parentManifestRank ?? null,
    lastParentManifestRank: scope.items.at(-1)?.parentManifestRank ?? null,
  };
}

export async function persistWorkAcquisitionScope(db, scope) {
  const { data: source, error: sourceError } = await db.from("data_sources").select("id").eq("key", scope.sourceKey).single();
  if (sourceError || !source) throw sourceError || new Error("APJ SHUZO data source is missing.");
  const { data: run, error: runError } = await db.from("import_runs").insert({
    data_source_id: source.id,
    operation_type: "apj_work_scope_generation",
    status: "running",
    requested_count: scope.itemCount,
    metrics: { scopeName: scope.scopeName, version: scope.version, checksum: scope.checksum },
  }).select("id").single();
  if (runError || !run) throw runError || new Error("Work scope generation run creation failed.");
  const { data, error } = await db.rpc("record_work_acquisition_scope", {
    p_generation_run_id: run.id,
    p_data_source_id: source.id,
    p_scope_name: scope.scopeName,
    p_version: scope.version,
    p_checksum: scope.checksum,
    p_parent_manifest_scope: scope.parentManifest.scope,
    p_parent_manifest_version: scope.parentManifest.version,
    p_parent_manifest_checksum: scope.parentManifest.checksum,
    p_candidate_cap: scope.candidateCap,
    p_items: scope.items,
    p_metadata: { selection: "processed Manifest v4 Artists with reviewed exact APJ Artist ID" },
  });
  if (error) throw error;
  return { runId: run.id, ...data };
}
