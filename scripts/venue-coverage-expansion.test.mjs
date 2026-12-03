import { describe, expect, it } from "vitest";
import { buildVenueCoverageManifest, validateVenueCoverageSource, venueCoverageManifestChecksum } from "./build-venue-coverage-expansion.mjs";

const record = (overrides = {}) => ({
  id: "jp-test-museum",
  scope: "domestic",
  countryCode: "JP",
  region: "Kanto",
  name: "Test Museum",
  category: "art_museum",
  externalIdentity: { type: "official_domain", value: "museum.example" },
  officialUrl: "https://museum.example/",
  addressEvidenceUrl: "https://museum.example/access",
  eligibilityEvidenceUrls: ["https://museum.example/about"],
  currentDecision: "absent",
  proposedAction: "acquire_draft",
  reason: "Synthetic facility-level evidence.",
  confidence: "high",
  relationImpact: { potentialWorkCandidates: 3, protectedRelations: 0 },
  ...overrides,
});

const source = (records) => ({
  scope: "order34425-venue-coverage-expansion",
  version: "2026-12-03.1-proposal",
  reviewedAt: "2026-12-03T12:00:00.000Z",
  baseline: {},
  sourceCoverage: Array.from({ length: 4 }, (_, index) => ({ source: String(index) })),
  records,
});

describe("Order 344.25 Venue coverage manifest", () => {
  it("builds an order-independent immutable checksum and coverage summary", () => {
    const records = Array.from({ length: 20 }, (_, index) => record({ id: `candidate-${index}`, externalIdentity: { type: "official_domain", value: `museum-${index}.example` }, scope: index < 12 ? "domestic" : "overseas", countryCode: index < 12 ? "JP" : "US" }));
    const first = buildVenueCoverageManifest(source(records));
    const second = buildVenueCoverageManifest(source([...records].reverse()));
    expect(first.manifest.manifestChecksum).toBe(second.manifest.manifestChecksum);
    expect(first.summary).toMatchObject({ candidateCount: 20, byScope: { domestic: 12, overseas: 8 }, potentialWorkCandidatesCovered: 60 });
    expect(first.manifest.manifestChecksum).toBe(venueCoverageManifestChecksum(first.manifest.version, first.manifest.records));
  });

  it("rejects duplicate external identity and incomplete facility evidence", () => {
    const records = Array.from({ length: 20 }, (_, index) => record({ id: `candidate-${index}`, externalIdentity: { type: "official_domain", value: `museum-${Math.min(index, 18)}.example` } }));
    expect(() => validateVenueCoverageSource(source(records))).toThrow(/Duplicate external identity/);
    records[19].externalIdentity.value = "museum-19.example";
    records[19].addressEvidenceUrl = "";
    expect(() => validateVenueCoverageSource(source(records))).toThrow(/official\/address evidence/);
  });

  it("keeps ambiguous and historical records out of proposed acquisition", () => {
    const records = Array.from({ length: 20 }, (_, index) => record({
      id: `candidate-${index}`,
      externalIdentity: { type: "official_domain", value: `museum-${index}.example` },
      proposedAction: index === 0 ? "no_acquisition_historical" : index === 1 ? "no_acquisition_ambiguous_source" : "acquire_draft",
    }));
    const result = buildVenueCoverageManifest(source(records));
    expect(result.summary.proposedDraftAcquisitions).toBe(18);
    expect(result.summary.byProposedAction).toMatchObject({ acquire_draft: 18, no_acquisition_historical: 1, no_acquisition_ambiguous_source: 1 });
  });
});
