import { describe, expect, it } from "vitest";
import { selectApjCoverageSample, summarizeManifestWorkEvidence } from "./analyze-work-source-coverage.mjs";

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
});
