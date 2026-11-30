import type { SupabaseClient } from "@supabase/supabase-js";

type RunningImport = {
  id: string;
  started_at: string;
  metrics: Record<string, unknown> | null;
};

async function rows<T>(
  query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  context: string,
) {
  const { data, error } = await query;
  if (error || !data) throw new Error(`${context}: ${error?.message || "missing data"}`);
  return data;
}

export async function recoverExpiredArtistImport(
  db: SupabaseClient,
  expected: { manifestId: string; version: string; checksum: string; rankMin: number; rankMax: number },
) {
  const running = await rows<RunningImport>(db.from("import_runs")
    .select("id,started_at,metrics")
    .eq("operation_type", "wikidata_artist_initial_acquisition")
    .eq("status", "running")
    .limit(2), "Check running Artist imports");
  if (running.length > 1) throw new Error("Multiple running Artist acquisitions violate the execution contract.");
  if (!running.length) return { recovered: false, releasedClaims: 0 };

  const metrics = running[0].metrics || {};
  if (metrics.manifestId !== expected.manifestId
    || metrics.manifestVersion !== expected.version
    || metrics.manifestChecksum !== expected.checksum
    || Number(metrics.manifestRankMin) !== expected.rankMin
    || Number(metrics.manifestRankMax) !== expected.rankMax) {
    throw new Error("Running Artist acquisition is outside the approved Manifest rank recovery boundary.");
  }

  const { data, error } = await db.rpc("recover_stale_artist_initial_acquisition_run", {
    p_run_id: running[0].id,
  });
  if (error) {
    throw new Error(`Another Artist initial acquisition run is active or not safely recoverable: ${error.message}`);
  }
  const recovery = data as { releasedClaims?: number } | null;
  return { recovered: true, releasedClaims: Number(recovery?.releasedClaims || 0) };
}
