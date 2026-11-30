import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  APPROVED_ARTIST_PRODUCTION_REF,
  ARTIST_ACQUISITION_PHASES,
  ARTIST_MANIFEST_V4,
  artistManifestChecksum,
  isRetryableArtistAcquisitionError,
  validateArtistAcquisitionTarget,
} from "./lib/artist-acquisition-target";

const manifest = JSON.parse(readFileSync("data/artist-acquisition/mvp-artist-seed-manifest.v4.json", "utf8"));

describe("Artist Production acquisition target", () => {
  it("hard-binds Production and the three approved rank windows", () => {
    for (const [phase, window] of Object.entries(ARTIST_ACQUISITION_PHASES)) {
      expect(validateArtistAcquisitionTarget({
        target: "prod",
        projectRef: APPROVED_ARTIST_PRODUCTION_REF,
        supabaseUrl: `https://${APPROVED_ARTIST_PRODUCTION_REF}.supabase.co`,
        phase,
        batch: 50,
        manifest,
      })).toMatchObject({ phase, ...window, batch: 50 });
    }
  });

  it("rejects STG, implicit remote, changed manifests, and oversized batches", () => {
    const base = {
      target: "prod" as const,
      projectRef: APPROVED_ARTIST_PRODUCTION_REF,
      supabaseUrl: `https://${APPROVED_ARTIST_PRODUCTION_REF}.supabase.co`,
      phase: "D1",
      batch: 50,
      manifest,
    };
    expect(() => validateArtistAcquisitionTarget({ ...base, projectRef: "steibqgeoqcsfsafaqcv" })).toThrow("approved Production");
    expect(() => validateArtistAcquisitionTarget({ ...base, supabaseUrl: "https://steibqgeoqcsfsafaqcv.supabase.co" })).toThrow("approved Production");
    expect(artistManifestChecksum(manifest)).toBe(ARTIST_MANIFEST_V4.checksum);
    expect(() => validateArtistAcquisitionTarget({ ...base, manifest: { ...manifest, checksum: "a".repeat(64) } })).toThrow("Manifest v4");
    const changedMembership = structuredClone(manifest);
    changedMembership.artists[0].qid = "Q999999999";
    expect(() => validateArtistAcquisitionTarget({ ...base, manifest: changedMembership })).toThrow("Manifest v4");
    expect(() => validateArtistAcquisitionTarget({ ...base, batch: 51 })).toThrow("1 to 50");
    expect(() => validateArtistAcquisitionTarget({ ...base, phase: "D4" })).toThrow("D1, D2, or D3");
  });

  it("retries only bounded transient provider failures", () => {
    expect(isRetryableArtistAcquisitionError(new Error("Artist provider batch was incomplete; no settlement was applied"))).toBe(true);
    expect(isRetryableArtistAcquisitionError(new Error("fetch failed: ECONNRESET"))).toBe(true);
    expect(isRetryableArtistAcquisitionError(new Error("Artist source and Inventory ownership mismatch after timeout"))).toBe(false);
    expect(isRetryableArtistAcquisitionError(new Error("Manifest rank boundary mismatch"))).toBe(false);
    expect(isRetryableArtistAcquisitionError(new Error("permission denied by RLS"))).toBe(false);
  });
});
