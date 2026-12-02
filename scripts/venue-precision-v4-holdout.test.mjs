import { describe, expect, it } from "vitest";
import { allocateStratifiedSample, macroRegion, selectHoldout } from "./select-venue-precision-v4-holdout.mjs";

function record(index, category, region, evidence = false) {
  return {
    venueId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    qids: [`Q${1_000 + index}`],
    name: `Venue ${index}`,
    officialUrl: evidence ? `https://example.jp/${index}` : null,
    facilityCategory: category,
    decision: "keep",
    directTypeIds: ["Q207694"],
    reasonCode: "core_art_class",
    region,
  };
}

describe("Venue v4 final holdout", () => {
  it("allocates at least one record to every non-empty stratum", () => {
    const allocation = allocateStratifiedSample({ a: 50, b: 4, c: 1 }, 10);
    expect(Object.values(allocation).every((count) => count >= 1)).toBe(true);
    expect(Object.values(allocation).reduce((sum, count) => sum + count, 0)).toBe(10);
    expect(allocation.c).toBe(1);
  });

  it("keeps policy examples out and records probabilities/weights", () => {
    const records = [
      record(1, "art_museum", "東京都", true),
      record(2, "art_museum", "東京都"),
      record(3, "photography", "北海道", true),
      record(4, "gallery", "大阪府", true),
    ];
    const manifest = {
      records,
      samplingMetadata: records.map((item) => ({ venueId: item.venueId, region: item.region, prefecture: null, city: null })),
    };
    const existing = { records: [{ qid: "Q1001" }] };
    const result = selectHoldout(manifest, existing, 3);
    expect(result.selected).toHaveLength(3);
    expect(result.selected.flatMap((item) => item.qids)).not.toContain("Q1001");
    expect(result.selected.every((item) => item.selectionProbability > 0 && item.samplingWeight >= 1)).toBe(true);
  });

  it("maps Japanese regions without treating unknown as absent", () => {
    expect(macroRegion({ prefecture: "北海道" })).toBe("hokkaido");
    expect(macroRegion({ region: "佐倉市" })).toBe("kanto");
    expect(macroRegion({ region: "北区" })).toBe("unknown");
    expect(macroRegion({ region: "東京都" })).toBe("kanto");
    expect(macroRegion({})).toBe("unknown");
  });
});
