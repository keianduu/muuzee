import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  buildArtistSeedManifestV3,
  mergeArtistEvidenceV3,
  selectArtistSeedCandidatesV3,
  selectionEligibility,
} from "./lib/artist-seed-manifest-v3.mjs";

function exhibition(id, region = "japan", overrides = {}) {
  return {
    sourceExhibitionId: id,
    title: `Exhibition ${id}`,
    year: "2024",
    museum: `Museum ${id}`,
    region,
    role: "Artist",
    url: `https://example.test/exhibitions/${id}`,
    documentedParticipantCount: 2,
    ...overrides,
  };
}

function collection(source, objectCount = 1) {
  return { source, sourceRecordId: source, museum: source, objectCount, url: `https://example.test/${source}`, license: "CC0-1.0" };
}

describe("Artist seed manifest v3", () => {
  it("separates must-have, exhibition, and discovery eligibility without conflating collections and shows", () => {
    const candidates = mergeArtistEvidenceV3({
      exhibitionPools: [{ source: "shows", artists: [
        { qid: "Q1", exhibitions: [exhibition("e1"), exhibition("e2")] },
        { qid: "Q2", exhibitions: [exhibition("e3")] },
      ] }],
      collectionEvidence: [
        { qid: "Q3", collections: [collection("met", 12), collection("nga", 3)] },
      ],
    });
    expect(selectionEligibility(candidates.find((item) => item.qid === "Q1"))).toMatchObject({ exhibition: true, discovery: true });
    expect(selectionEligibility(candidates.find((item) => item.qid === "Q2"))).toMatchObject({ exhibition: false, discovery: true });
    expect(selectionEligibility(candidates.find((item) => item.qid === "Q3"))).toMatchObject({ must_have: true, exhibition: false, discovery: true });
  });

  it("deduplicates QIDs across categories and preserves all applicable evidence", () => {
    const input = {
      exhibitionPools: [{ source: "shows", artists: [{ qid: "Q1", exhibitions: [exhibition("e1"), exhibition("e2")] }] }],
      collectionEvidence: [{ qid: "Q1", collections: [collection("met", 30)] }],
      mustHaveReference: { artists: [{ qid: "Q1", name: "One", group: "reference" }] },
      benchmarks: { mustHaveReference: [{ qid: "Q1" }], independentFamous: [] },
    };
    const manifest = buildArtistSeedManifestV3(input);
    expect(manifest.artists).toHaveLength(1);
    expect(manifest.artists[0]).toMatchObject({ primarySelectionCategory: "must_have", selectionCategories: ["must_have", "exhibition", "discovery"] });
    expect(manifest.artists[0].exhibitions).toHaveLength(2);
    expect(manifest.artists[0].collectionEvidence).toHaveLength(1);
  });

  it("excludes acquired QIDs but not historical unacquired manifest membership", () => {
    const candidates = mergeArtistEvidenceV3({
      collectionEvidence: ["Q1", "Q2", "Q3"].map((artistQid) => ({ qid: artistQid, collections: [collection("met", 1)] })),
    });
    const selected = selectArtistSeedCandidatesV3(candidates, {
      acquiredQids: ["Q1"],
      historicalManifestQids: ["Q2"],
      maxArtists: 3,
    });
    expect(selected.map((item) => item.qid).sort()).toEqual(["Q2", "Q3"]);
  });

  it("uses cumulative category coverage when building an incremental manifest", () => {
    const candidates = mergeArtistEvidenceV3({
      exhibitionPools: [{ source: "shows", artists: [
        { qid: "Q2", exhibitions: [exhibition("e1"), exhibition("e2")] },
      ] }],
      collectionEvidence: [
        { qid: "Q1", collections: [collection("met", 30)] },
        { qid: "Q3", collections: [collection("met", 1)] },
      ],
    });
    const selected = selectArtistSeedCandidatesV3(candidates, {
      maxArtists: 2,
      categoryTargets: { must_have: 1, exhibition: 1, discovery: 1 },
      cumulativeCoverage: { categories: { must_have: 1 } },
    });
    expect(selected.map((item) => item.qid)).toEqual(["Q2", "Q3"]);
  });

  it("can constrain a revision to a pre-audited QID allowlist", () => {
    const candidates = mergeArtistEvidenceV3({
      collectionEvidence: ["Q1", "Q2", "Q3"].map((artistQid) => ({ qid: artistQid, collections: [collection("met", 1)] })),
    });
    const selected = selectArtistSeedCandidatesV3(candidates, { allowedQids: ["Q1", "Q3"], maxArtists: 3 });
    expect(selected.map((item) => item.qid).sort()).toEqual(["Q1", "Q3"]);
  });

  it("is deterministic and produces nested 1k/3k/5k prefixes", () => {
    const collectionEvidence = Array.from({ length: 5_000 }, (_, index) => ({
      qid: `Q${index + 1}`,
      collections: [collection("met", 1)],
    }));
    const input = { collectionEvidence, benchmarks: { mustHaveReference: [], independentFamous: [] } };
    const first = buildArtistSeedManifestV3(input);
    const second = buildArtistSeedManifestV3(input);
    expect(first.checksum).toBe(second.checksum);
    expect(first.artists).toHaveLength(5_000);
    expect(first.quality.sizeComparison.map((entry) => entry.selected)).toEqual([1_000, 3_000, 5_000]);
    expect(first.artists.slice(0, 1_000).map((item) => item.qid)).toEqual(second.artists.slice(0, 1_000).map((item) => item.qid));
  });

  it("keeps the committed v3 checksum and exact QIDs deterministic", () => {
    const path = "data/artist-acquisition/mvp-artist-seed-manifest.v3.json";
    if (!readFileSync(path, "utf8")) throw new Error("Manifest v3 is missing");
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    expect(manifest.schemaVersion).toBe(3);
    expect(manifest.artists.length).toBeLessThanOrEqual(5_000);
    expect(manifest.artists.length).toBeGreaterThanOrEqual(1_000);
    expect(new Set(manifest.artists.map((artist) => artist.qid)).size).toBe(manifest.artists.length);
    const reference = JSON.parse(readFileSync("data/artist-acquisition/artist-must-have-reference.v3.json", "utf8"));
    const selected = new Set(manifest.artists.map((artist) => artist.qid));
    expect(reference.artists.every((artist) => selected.has(artist.qid))).toBe(true);
    expect(manifest.sources.some((source) => /sikart/i.test(source.key))).toBe(false);
  });

  it("keeps v3 historical and publishes only the audited v4 eligibility set", () => {
    const v3 = JSON.parse(readFileSync("data/artist-acquisition/mvp-artist-seed-manifest.v3.json", "utf8"));
    const v4 = JSON.parse(readFileSync("data/artist-acquisition/mvp-artist-seed-manifest.v4.json", "utf8"));
    const audit = JSON.parse(readFileSync("data/artist-acquisition/artist-eligibility-audit.v3.json", "utf8"));
    const allowed = new Set(audit.records.filter((record) => record.status === "eligible").map((record) => record.qid));
    expect(v3.checksum).toBe("8c507031d0dbcf0d7cda9e9aafea8a73c1c4057b8f28434ea17647cc03b3dac3");
    expect(v4).toMatchObject({ version: "2026-11-29.4", checksum: "bc96a9c0a4991fda19ca5152980e696eed97a6dbc2d86f6f592013fc78a59688" });
    expect(v4.artists).toHaveLength(4_715);
    expect(v4.artists.every((artist) => allowed.has(artist.qid))).toBe(true);
    expect(v4.artists.some((artist) => artist.qid === "Q23")).toBe(false);
    expect(new Set(v4.artists.map((artist) => artist.qid)).size).toBe(v4.artists.length);
    const important = JSON.parse(readFileSync("data/artist-acquisition/artist-must-have-reference.v3.json", "utf8"));
    const selected = new Set(v4.artists.map((artist) => artist.qid));
    expect(important.artists.every((artist) => selected.has(artist.qid))).toBe(true);
    expect(v4.quality).toMatchObject({
      mustHaveReference: { total: 16, covered: 16 },
      independentFamous: { total: 24, covered: 24 },
      collectionBreadth: { total: 250, covered: 249 },
    });
  });
});
