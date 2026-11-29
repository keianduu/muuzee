export const APPROVED_ARTIST_CANARY_STG_REF = "steibqgeoqcsfsafaqcv";

export function validateArtistCanaryTarget(input: {
  stg: boolean;
  projectRef?: string;
  supabaseUrl: string;
  count: number;
  batch: number;
  maxManifestRank?: number;
}) {
  const api = new URL(input.supabaseUrl);
  if (input.stg) {
    if (input.projectRef !== APPROVED_ARTIST_CANARY_STG_REF || api.hostname !== `${APPROVED_ARTIST_CANARY_STG_REF}.supabase.co`) {
      throw new Error("Artist canary target is not the approved STG project.");
    }
  } else if (!/^(127\.0\.0\.1|localhost)$/.test(api.hostname)) {
    throw new Error("Artist canary remote execution requires explicit --stg.");
  }
  const maxManifestRank = input.maxManifestRank == null
    ? null
    : Math.floor(input.maxManifestRank);
  if (input.stg && (maxManifestRank == null
    || !Number.isInteger(maxManifestRank)
    || maxManifestRank < 1
    || maxManifestRank > 50)) {
    throw new Error("Approved STG Artist canary requires a manifest rank boundary from 1 to 50.");
  }
  const count = Math.max(1, Math.min(input.stg ? 50 : 1000, Math.floor(input.count)));
  const batch = Math.max(1, Math.min(50, Math.floor(input.batch)));
  return { count, batch, maxManifestRank };
}
