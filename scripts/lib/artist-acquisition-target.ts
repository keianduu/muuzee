import { createHash } from "node:crypto";

export const APPROVED_ARTIST_PRODUCTION_REF = "lqinmolonctddovltujy";
export const APPROVED_ARTIST_STG_REF = "steibqgeoqcsfsafaqcv";
export const ARTIST_MANIFEST_V4 = {
  scope: "mvp-museum-artist-foundation",
  version: "2026-11-29.4",
  checksum: "bc96a9c0a4991fda19ca5152980e696eed97a6dbc2d86f6f592013fc78a59688",
  count: 4_715,
} as const;

export const ARTIST_ACQUISITION_PHASES = {
  D1: { rankMin: 1, rankMax: 50 },
  D2: { rankMin: 51, rankMax: 250 },
  D3: { rankMin: 251, rankMax: ARTIST_MANIFEST_V4.count },
} as const;

export type ArtistAcquisitionPhase = keyof typeof ARTIST_ACQUISITION_PHASES;

export function artistManifestChecksum(manifest: Record<string, unknown>) {
  const payload = { ...manifest };
  delete payload.checksum;
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function isRetryableArtistAcquisitionError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /Artist provider batch was incomplete|Wikidata entity response omitted|\b(?:429|502|503|504)\b|rate.?limit|timed? ?out|timeout|fetch failed|network|ECONN(?:RESET|REFUSED|ABORTED)|EAI_AGAIN|ENET(?:UNREACH|DOWN)|socket hang up/i.test(message)
    && !/identity|ownership|contract|manifest|rank|boundary|outside|security|permission|forbidden|unauthorized|RLS|row.level|duplicate|publication|provenance|integrity/i.test(message);
}

export function validateArtistAcquisitionTarget(input: {
  target: "local" | "prod";
  projectRef?: string;
  supabaseUrl: string;
  phase: string;
  batch: number;
  manifest: Record<string, unknown> & {
    scope: string;
    version: string;
    checksum: string;
    artists: Array<{ rank?: number; qid?: string }>;
  };
}) {
  const phase = input.phase.toUpperCase() as ArtistAcquisitionPhase;
  const rankWindow = ARTIST_ACQUISITION_PHASES[phase];
  if (!rankWindow) throw new Error("Artist acquisition phase must be D1, D2, or D3.");
  const api = new URL(input.supabaseUrl);
  if (input.target === "prod") {
    if (input.projectRef !== APPROVED_ARTIST_PRODUCTION_REF
      || api.protocol !== "https:"
      || api.hostname !== `${APPROVED_ARTIST_PRODUCTION_REF}.supabase.co`) {
      throw new Error("Artist acquisition target is not the approved Production project.");
    }
  } else if (api.protocol !== "http:" || !/^(127\.0\.0\.1|localhost)$/.test(api.hostname)) {
    throw new Error("LOCAL Artist acquisition requires a LOCAL Supabase URL.");
  }
  if (input.manifest.scope !== ARTIST_MANIFEST_V4.scope
    || input.manifest.version !== ARTIST_MANIFEST_V4.version
    || input.manifest.checksum !== ARTIST_MANIFEST_V4.checksum
    || artistManifestChecksum(input.manifest) !== ARTIST_MANIFEST_V4.checksum
    || input.manifest.artists.length !== ARTIST_MANIFEST_V4.count
    || input.manifest.artists.some((artist, index) => artist.rank !== index + 1 || !/^Q\d+$/.test(artist.qid || ""))
    || new Set(input.manifest.artists.map((artist) => artist.qid)).size !== ARTIST_MANIFEST_V4.count) {
    throw new Error("Artist acquisition requires the approved immutable Manifest v4 contract.");
  }
  const batch = Math.floor(input.batch);
  if (!Number.isInteger(batch) || batch < 1 || batch > 50) {
    throw new Error("Artist acquisition batch must contain 1 to 50 records.");
  }
  return { phase, ...rankWindow, batch };
}
