import { describe, expect, it } from "vitest";
import { buildVenueEligibilityV5Manifest } from "./build-venue-precision-v5.mjs";

function record(id, overrides = {}) {
  return {
    venueId: id,
    qids: [`Q${Number(id.slice(-1)) + 10}`],
    name: `Venue ${id}`,
    nameEn: null,
    venueType: "museum",
    publicationStatus: "draft",
    officialUrl: null,
    countryCode: "JP",
    directTypeIds: ["Q207694"],
    discoveryRootIds: ["Q33506"],
    previousDecision: "keep",
    decision: "keep",
    transition: "keep->keep",
    transitionReason: "core_art_class",
    facilityCategory: "art_museum",
    identityEvidence: "wikidata_saved_payload",
    relevanceEvidence: "wikidata_saved_payload",
    activityEvidence: "wikidata_saved_payload",
    confidence: "high",
    reasonCode: "core_art_class",
    matchedClassIds: ["Q207694"],
    evidenceUrls: [],
    geographicScope: "japan",
    relationStateComplete: true,
    relationCounts: { all: {}, serviceProtection: {}, auditHistory: {} },
    relationImpact: { hasServiceProtection: false, hasAuditHistory: false, serviceProtectionTotal: 0, auditHistoryTotal: 0 },
    ...overrides,
  };
}

describe("Venue precision v5 manifest", () => {
  it("requires current official activity evidence and applies semantic closure evidence", () => {
    const records = [
      record("00000000-0000-4000-8000-000000000001"),
      record("00000000-0000-4000-8000-000000000002", { officialUrl: "https://museum.example.jp/" }),
      record("00000000-0000-4000-8000-000000000003", { qids: ["Q999"], officialUrl: "https://closed.example.jp/" }),
      record("00000000-0000-4000-8000-000000000004", { evidenceUrls: ["https://registry.example.jp/museum"] }),
    ];
    const artifact = { records, samplingMetadata: [], foreignKeys: [] };
    const semantic = {
      policyVersion: "2026-12-01.5-proposal",
      records: [{
        qid: "Q999", outcome: "verified_false", decision: "review", category: "historical_closed",
        evidenceUrls: ["https://official.example.jp/closure"], rationale: "Closed",
      }],
    };
    const result = buildVenueEligibilityV5Manifest(artifact, semantic, "2026-12-01T00:00:00.000Z");
    expect(result.manifest.records.map(({ decision, reasonCode }) => ({ decision, reasonCode }))).toEqual([
      { decision: "review", reasonCode: "official_activity_evidence_required" },
      { decision: "keep", reasonCode: "core_art_class" },
      { decision: "review", reasonCode: "semantic_historical_signal" },
      { decision: "keep", reasonCode: "core_art_class" },
    ]);
  });
});
