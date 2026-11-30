import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  artistImageCandidateSettlement,
  assertArtistImageSourceOwnership,
  isTransientArtistImageProviderError,
  mapConcurrentFailClosed,
  type ArtistImageDiscoveryInventoryRow,
} from "./artist-image-acquisition";
import type { ArtistImageDiscoveryCandidate } from "./artist-image-discovery";
import type { WikidataArtist } from "./artist-types";

const migration = readFileSync(
  join(process.cwd(), "supabase/migrations/202611300001_artist_image_discovery_inventory.sql"),
  "utf8",
);
const runner = readFileSync(join(process.cwd(), "scripts/run-artist-image-acquisition.ts"), "utf8");

const artist: WikidataArtist = {
  qid: "Q296", name: "Claude Monet", nameEn: "Claude Monet", nameNative: null,
  aliases: [], birthDate: null, birthYear: 1840, deathDate: null, deathYear: 1926,
  nationalityCountryCode: "FR", nationalityQids: [], birthCountryCode: "FR",
  birthPlace: null, occupation: [], fieldOfWork: [], movement: [],
  imageFileTitle: "Claude Monet portrait.jpg", commonsCategory: "Claude Monet",
  wikipediaArticleTitle: "Claude Monet", wikipediaLanguage: "en", officialUrl: null, raw: {},
};
const inventory: ArtistImageDiscoveryInventoryRow = {
  id: "inventory", manifest_id: "manifest", manifest_rank: 1,
  artist_id: "artist", wikidata_source_record_id: "source", external_id: "Q296",
  attempt_count: 1,
};
const source = {
  id: "source", artist_id: "artist", external_id: "Q296",
  raw_payload: {
    normalized: artist,
    imageDiscoveryHints: {
      p18: artist.imageFileTitle, commonsCategory: artist.commonsCategory,
      wikipediaArticleTitle: artist.wikipediaArticleTitle,
      wikipediaLanguage: artist.wikipediaLanguage,
    },
  },
};

describe("Artist image acquisition contract", () => {
  it("requires exact source ownership and normalized discovery hints", () => {
    expect(assertArtistImageSourceOwnership(inventory, source)).toBe(artist);
    expect(() => assertArtistImageSourceOwnership(inventory, {
      ...source, raw_payload: { ...source.raw_payload, imageDiscoveryHints: { ...source.raw_payload.imageDiscoveryHints, p18: "Other.jpg" } },
    })).toThrow("ownership or hint compatibility mismatch");
    expect(() => assertArtistImageSourceOwnership({ ...inventory, artist_id: "other" }, source)).toThrow();
  });

  it("creates a deterministic candidate settlement without rights approval", () => {
    const candidate: ArtistImageDiscoveryCandidate = {
      fileTitle: "File:Claude Monet portrait.jpg", discoverySource: "wikidata_p18",
      subjectType: "portrait_photo", score: 47,
      metadata: {
        fileTitle: "File:Claude Monet portrait.jpg",
        imageUrl: "https://upload.wikimedia.org/portrait.jpg", thumbnailUrl: null,
        sourceUrl: "https://commons.wikimedia.org/wiki/File:Claude_Monet_portrait.jpg",
        author: null, credit: null, licenseShortName: null, licenseUrl: null,
        usageTerms: null, raw: {},
      },
    };
    const first = artistImageCandidateSettlement(artist, candidate);
    const second = artistImageCandidateSettlement(artist, candidate);
    expect(first).toEqual(second);
    expect(first).not.toHaveProperty("rightsStatus");
    expect(first).not.toHaveProperty("isPrimary");
  });

  it("persists an exact Manifest-bound resumable checkpoint", () => {
    expect(migration).toContain("create table public.artist_image_discovery_inventory");
    expect(migration).toContain("unique (manifest_id, external_id)");
    expect(migration).toContain("target.manifest_rank between p_rank_min and p_rank_max");
    expect(migration).toContain("(run.metrics ->> 'manifestRankMin')::integer = p_rank_min");
    expect(migration).toContain("v_inventory.manifest_rank between");
    expect(migration).toContain("for update skip locked");
    expect(migration).toContain("target.attempt_count >= p_max_attempts");
    expect(migration).toContain("candidate_count between 0 and 1");
    expect(migration).toContain("jsonb_array_length(coalesce(p_candidates, '[]'::jsonb)) > 1");
    expect(migration).toContain("import_runs_single_running_artist_image_discovery_uq");
    expect(migration).toContain("recover_stale_artist_image_discovery_run");
    expect(migration).toContain("active recovery grace period");
    expect(migration).toContain("still owns an active lease");
    expect(migration).toContain("'unreviewed', 'needs_review'");
    expect(migration).not.toMatch(/insert into public\.media_assets/i);
    expect(migration).not.toMatch(/update public\.media_assets/i);
    expect(migration).not.toMatch(/rights_status = 'approved'/i);
  });

  it("hard-binds remote execution to the approved Production project", () => {
    expect(runner).toContain("APPROVED_ARTIST_PRODUCTION_REF");
    expect(runner).toContain("mvp-artist-seed-manifest.v4.json");
    expect(runner).toContain("artistManifestChecksum(manifest)");
    expect(runner).toContain("recoverExpiredArtistImageDiscoveryRun");
    expect(runner).toContain("finished_at: new Date().toISOString()");
    expect(runner).not.toContain("completed_at: new Date().toISOString()");
    expect(runner).not.toContain("error_message:");
    expect(runner).not.toContain("--stg");
  });

  it("retries only transient provider failures", () => {
    expect(isTransientArtistImageProviderError(new Error("HTTP 429 Too Many Requests"))).toBe(true);
    expect(isTransientArtistImageProviderError(new Error("HTTP 503 Service Unavailable"))).toBe(true);
    expect(isTransientArtistImageProviderError(new Error("External request timed out"))).toBe(true);
    expect(isTransientArtistImageProviderError(new SyntaxError("Unexpected token in JSON"))).toBe(false);
    expect(isTransientArtistImageProviderError(new Error("Artist ownership mismatch"))).toBe(false);
  });

  it("waits for in-flight work and starts no new work after a fatal failure", async () => {
    const started: number[] = [];
    const completed: number[] = [];
    let releaseSlow: (() => void) | undefined;
    const slow = new Promise<void>((resolve) => { releaseSlow = resolve; });

    const run = mapConcurrentFailClosed([0, 1, 2, 3], 2, async (item) => {
      started.push(item);
      if (item === 0) throw new Error("integrity failure");
      await slow;
      completed.push(item);
      return item;
    });
    await Promise.resolve();
    expect(started).toEqual([0, 1]);
    let rejected = false;
    void run.catch(() => { rejected = true; });
    await Promise.resolve();
    expect(rejected).toBe(false);
    releaseSlow?.();
    await expect(run).rejects.toThrow("integrity failure");
    expect(completed).toEqual([1]);
    expect(started).toEqual([0, 1]);
  });
});
