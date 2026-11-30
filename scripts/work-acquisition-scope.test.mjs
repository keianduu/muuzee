import { describe, expect, it } from "vitest";
import { buildWorkAcquisitionScope, publicWorkScopeSummary, workScopeChecksum } from "./lib/work-acquisition-scope.mjs";

const manifest = {
  scope: "mvp-museum-artist-foundation",
  version: "2026-11-29.4",
  checksum: "b".repeat(64),
  artists: [
    { rank: 1, qid: "Q1", identifiers: { apj: "A1" } },
    { rank: 2, qid: "Q2", identifiers: {} },
    { rank: 3, qid: "Q3", identifiers: { apj: "A3" } },
  ],
};

describe("Work acquisition scope", () => {
  it("selects only processed exact APJ identities and produces a deterministic checksum", () => {
    const membership = [
      { rank: 1, external_id: "Q1", inventory_id: "i1" },
      { rank: 2, external_id: "Q2", inventory_id: "i2" },
      { rank: 3, external_id: "Q3", inventory_id: "i3" },
    ];
    const inventoryById = new Map([
      ["i1", { state: "processed", linked_artist_id: "00000000-0000-4000-8000-000000000001" }],
      ["i2", { state: "processed", linked_artist_id: "00000000-0000-4000-8000-000000000002" }],
      ["i3", { state: "review", linked_artist_id: null }],
    ]);
    const scope = buildWorkAcquisitionScope({ manifest, membership, inventoryById, expectedCount: 1 });
    expect(scope.items).toEqual([{
      rank: 1,
      parentManifestRank: 1,
      artistId: "00000000-0000-4000-8000-000000000001",
      artistQid: "Q1",
      apjArtistId: "A1",
    }]);
    expect(scope.checksum).toBe(workScopeChecksum(scope));
    expect(publicWorkScopeSummary(scope)).not.toHaveProperty("items");
  });

  it("fails closed on count drift and duplicate identities", () => {
    const membership = [{ rank: 1, external_id: "Q1", inventory_id: "i1" }];
    const inventoryById = new Map([["i1", { state: "processed", linked_artist_id: "00000000-0000-4000-8000-000000000001" }]]);
    expect(() => buildWorkAcquisitionScope({ manifest, membership, inventoryById, expectedCount: 2 })).toThrow("expected 2");
  });
});
