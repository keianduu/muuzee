import { describe, expect, it } from "vitest";
import {
  selectApjCoverageSample,
  summarizeCandidateCaps,
  summarizeManifestWorkEvidence,
} from "./analyze-work-source-coverage.mjs";

describe("Work source coverage analysis", () => {
  it("selects a deterministic bounded sample across the ranked APJ population", () => {
    const artists = Array.from({ length: 25 }, (_, index) => ({
      rank: index + 1,
      identifiers: index % 2 === 0 ? { apj: `A${index + 1}` } : {},
    }));
    const sample = selectApjCoverageSample(artists, 5);
    expect(sample.map((artist) => artist.rank)).toEqual([1, 7, 13, 19, 25]);
  });

  it("keeps source identifier coverage separate from documented Work counts", () => {
    const summary = summarizeManifestWorkEvidence([
      { identifiers: { apj: "A1", metConstituent: "M1" }, collectionEvidence: [{ source: "met-open-access", objectCount: 8 }] },
      { identifiers: { ngaConstituent: "N1" }, collectionEvidence: [{ source: "nga-open-data", objectCount: 2 }] },
    ]);
    expect(summary.sourceIdentifierCoverage).toMatchObject({ apj: 1, metConstituent: 1, ngaConstituent: 1 });
    expect(summary.collectionEvidence).toEqual({
      "met-open-access": { artists: 1, documentedObjects: 8, cap3: 3, cap5: 5 },
      "nga-open-data": { artists: 1, documentedObjects: 2, cap3: 2, cap5: 2 },
    });
  });

  it("compares uniform and category-based caps without treating them as approved scope", () => {
    const artists = [
      { primarySelectionCategory: "must_have", collectionEvidence: [{ source: "met", objectCount: 80 }] },
      { primarySelectionCategory: "exhibition", collectionEvidence: [{ source: "met", objectCount: 12 }] },
      { primarySelectionCategory: "discovery", collectionEvidence: [{ source: "nga", objectCount: 3 }] },
    ];
    const summary = summarizeCandidateCaps(artists, [5, 10, 20, 30, 50]);
    expect(summary.uniformTheoreticalCaps).toEqual({ 5: 15, 10: 30, 20: 60, 30: 90, 50: 150 });
    expect(summary.sourceCaps.met.caps).toEqual({ 5: 10, 10: 20, 20: 32, 30: 42, 50: 62 });
    expect(summary.sourceCaps.nga.caps).toEqual({ 5: 3, 10: 3, 20: 3, 30: 3, 50: 3 });
    expect(summary.tieredScenarios.approximately_50k.theoreticalMaximum).toBe(35);
    expect(summary.tieredScenarios.approximately_100k.theoreticalMaximum).toBe(60);
  });
});
