import { describe, expect, it } from "vitest";
import { selectV8IndependentHoldout } from "./select-venue-precision-v8-holdout.mjs";

function record(index) {
  return {
    venueId: `internal-${index}`,
    qids: [`Q${index}`],
    name: `Venue ${index}`,
    nameEn: null,
    officialUrl: `https://example.test/${index}`,
    evidenceUrls: [],
    countryCode: "JP",
    facilityCategory: "art_museum",
    geographicScope: "japan",
    directTypeIds: ["Q207694"],
    decision: "keep",
  };
}

describe("Venue precision v8 independent holdout", () => {
  it("freezes the manifest, excludes development identities, and selects a deterministic UUID-free SRS", () => {
    const records = Array.from({ length: 611 }, (_, index) => record(index));
    const manifest = {
      policyVersion: "2026-12-03.8-proposal",
      checksum: "0e9533a2b1fe00a0802cfa0e29e51f23377dd35078ea9749e2c44c144ba4cca6",
      records,
      samplingMetadata: records.map((row) => ({ venueId: row.venueId, prefecture: "東京都" })),
    };
    const args = { manifest, exclusions: [{ records: [{ qid: "Q0" }] }], sampleSize: 150, seed: "fixed" };
    const first = selectV8IndependentHoldout(args);
    const second = selectV8IndependentHoldout(args);
    expect(first.selected).toEqual(second.selected);
    expect(first).toMatchObject({ populationSize: 611, developmentCaseCount: 1, samplingFrameSize: 610, sampleSize: 150 });
    expect(first.selectionProbability).toBeCloseTo(150 / 610);
    expect(first.selected.some((row) => row.qids.includes("Q0"))).toBe(false);
    expect(first.selected.every((row) => !("venueId" in row))).toBe(true);
  });
});
