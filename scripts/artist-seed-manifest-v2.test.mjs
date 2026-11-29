import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  buildArtistSeedManifestV2,
  exhibitionProjectKey,
  isScreeningOnlyEvidence,
  mergeEvidencePools,
  qualifyingArtist,
  selectArtistSeedCandidatesV2,
} from "./lib/artist-seed-manifest-v2.mjs";

function exhibition(id, region, overrides = {}) {
  return {
    sourceExhibitionId: id,
    title: `Exhibition ${id}`,
    year: "2024",
    museum: `Museum ${id}`,
    region,
    role: "Artist",
    url: `https://example.test/${id}`,
    documentedParticipantCount: 2,
    ...overrides,
  };
}

function pool(source, artists) { return { source, artists }; }

describe("Artist seed manifest v2", () => {
  it("uses exhibition location rather than nationality and requires two projects", () => {
    const [artist] = mergeEvidencePools([pool("japan-source", [{
      qid: "Q1", name: "Artist", nationality: "American",
      exhibitions: [exhibition("1", "japan"), exhibition("2", "japan")],
    }])]);
    expect(qualifyingArtist(artist)).toBe(true);
    const manifest = buildArtistSeedManifestV2({ pools: [pool("japan-source", [{ qid: "Q1", name: "Artist", exhibitions: [exhibition("1", "japan"), exhibition("2", "japan")] }])], previousManifest: { artists: [] } });
    expect(manifest.artists[0].exhibitionRegions).toEqual(["japan"]);
    expect(manifest.artists[0]).not.toHaveProperty("nationality");
    expect(manifest.criteria.activityRegionBasis).toContain("nationality is not used");
  });

  it("deduplicates explicit tours and conservative cross-source title/year matches", () => {
    const pools = [
      pool("source-a", [{ qid: "Q1", exhibitions: [
        exhibition("a1", "europe", { title: "Shared Show", museum: "Museum A", tourRootId: "tour-1" }),
        exhibition("a2", "europe", { title: "Shared Show", museum: "Museum B", tourRootId: "tour-1" }),
      ] }]),
      pool("source-b", [{ qid: "Q1", exhibitions: [
        exhibition("b1", "europe", { title: "Independent Show", museum: "Museum C" }),
        exhibition("b2", "europe", { title: "Independent Show", museum: "Museum D" }),
      ] }]),
    ];
    const [artist] = mergeEvidencePools(pools);
    expect(new Set([...artist.evidence.values()].map(exhibitionProjectKey)).size).toBe(2);
    expect(qualifyingArtist(artist)).toBe(true);
  });

  it("does not call a show solo when only QID-resolved participants equal one", () => {
    const manifest = buildArtistSeedManifestV2({
      pools: [pool("source", [{ qid: "Q1", exhibitions: [
        exhibition("1", "north_america", { solo: true, documentedParticipantCount: 3 }),
        exhibition("2", "north_america", { solo: true, documentedParticipantCount: 1 }),
      ] }])],
      previousManifest: { artists: [] },
    });
    expect(manifest.artists[0].soloOrRetrospective).toBe(true);
    expect(manifest.artists[0].exhibitions.map((item) => item.solo)).toEqual([false, true]);
  });

  it("excludes screening-only participation while retaining visual-art exhibitions", () => {
    expect(isScreeningOnlyEvidence({ title: "Artists' Film Screening Series" })).toBe(true);
    const candidates = mergeEvidencePools([pool("source", [{ qid: "Q1", exhibitions: [
      exhibition("1", "north_america", { title: "Artists' Film Screening Series" }),
      exhibition("2", "north_america", { title: "Video Art and the Moving Image" }),
      exhibition("3", "north_america", { title: "Contemporary Art Survey" }),
    ] }])]);
    expect(candidates[0].evidence.size).toBe(2);
    expect(qualifyingArtist(candidates[0])).toBe(true);
  });

  it("keeps independent regional pools eligible and deterministic without quota waivers", () => {
    const candidates = mergeEvidencePools([
      pool("jp", [{ qid: "Q1", exhibitions: [exhibition("j1", "japan"), exhibition("j2", "japan")] }]),
      pool("eu", [{ qid: "Q2", exhibitions: [exhibition("e1", "europe"), exhibition("e2", "europe")] }]),
      pool("na", [{ qid: "Q3", exhibitions: [exhibition("n1", "north_america"), exhibition("n2", "north_america")] }]),
      pool("bad", [{ qid: "Q4", exhibitions: [exhibition("x1", "japan")] }]),
    ]);
    expect(selectArtistSeedCandidatesV2(candidates, { maxArtists: 4, regionTarget: 1 }).map((item) => item.qid).sort()).toEqual(["Q1", "Q2", "Q3"]);
  });

  it("reports v1 changes, regional overlap, source coverage, and a stable checksum", () => {
    const input = {
      pools: [pool("source", [{ qid: "Q1", name: "One", exhibitions: [exhibition("1", "japan"), exhibition("2", "europe")] }])],
      previousManifest: { artists: [{ qid: "Q2" }] },
      sources: [{ key: "source" }],
    };
    const first = buildArtistSeedManifestV2(input);
    const second = buildArtistSeedManifestV2(input);
    expect(first.checksum).toBe(second.checksum);
    expect(first.counts).toMatchObject({ selected: 1, v1Added: 1, v1Retained: 0, v1Excluded: 1 });
    expect(first.counts.regionalOverlap["japan+europe"]).toBe(1);
    expect(first.counts.sourceCoverage.source).toBe(1);
  });

  it("commits a 1,000-Artist v2 with evidence-led regional coverage and no screening-only records", () => {
    const manifest = JSON.parse(readFileSync("data/artist-acquisition/mvp-artist-seed-manifest.v2.json", "utf8"));
    expect(manifest.artists).toHaveLength(1000);
    expect(new Set(manifest.artists.map((artist) => artist.qid)).size).toBe(1000);
    for (const value of Object.values(manifest.counts.regionalEvidence)) expect(value).toBeGreaterThanOrEqual(300);
    expect(manifest.counts.regionalEvidence.japan).toBeGreaterThanOrEqual(manifest.counts.regionalEvidence.north_america);
    expect(manifest.artists.every((artist) => artist.verifiedExhibitionCount >= 2)).toBe(true);
    expect(manifest.artists.flatMap((artist) => artist.exhibitions).some(isScreeningOnlyEvidence)).toBe(false);
  });
});
