import { describe, expect, it } from "vitest";
import { buildVenueEligibilityV4Manifest } from "./audit-venue-precision-v4.mjs";
import { indexVenueRelationCounts } from "./audit-venue-precision-v3.mjs";

const foreignKeys = [
  { schema_name: "public", table_name: "collection_holdings", column_name: "venue_id" },
  { schema_name: "public", table_name: "source_records", column_name: "venue_id" },
];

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

describe("Venue precision v4 manifest", () => {
  it("requires semantic evidence for high-risk gallery/craft classes and detects closure", () => {
    const records = [
      record("00000000-0000-4000-8000-000000000001", { qids: ["Q101"] }),
      record("00000000-0000-4000-8000-000000000002", { qids: ["Q102"], facilityCategory: "gallery", directTypeIds: ["Q1007870"] }),
      record("00000000-0000-4000-8000-000000000003", { qids: ["Q103"] }),
      record("00000000-0000-4000-8000-000000000004", { qids: ["Q104"], facilityCategory: "craft_design", directTypeIds: ["Q1575307"] }),
    ];
    const metadata = records.map((item) => ({
      venue_id: item.venueId,
      region: "東京都",
      prefecture: "東京都",
      city: null,
      has_dissolution_claim: item.qids[0] === "Q103",
    }));
    const semantic = {
      policyVersion: "2026-12-01.4-proposal",
      records: [{
        qid: "Q104",
        name: "Verified craft",
        outcome: "verified_correct",
        decision: "keep",
        category: "craft_design",
        evidenceUrls: ["https://example.jp/museum"],
        rationale: "Official facility evidence",
      }],
    };
    const relations = indexVenueRelationCounts(records.map((item) => item.venueId), foreignKeys, []);
    const result = buildVenueEligibilityV4Manifest({ records }, semantic, metadata, foreignKeys, relations, "2026-12-01T00:00:00.000Z");
    expect(result.manifest.records.map(({ decision, reasonCode }) => ({ decision, reasonCode }))).toEqual([
      { decision: "keep", reasonCode: "core_art_class" },
      { decision: "review", reasonCode: "semantic_evidence_required" },
      { decision: "review", reasonCode: "semantic_historical_signal" },
      { decision: "keep", reasonCode: "semantic_official_keep" },
    ]);
    expect(result.summary.integrity).toMatchObject({ partitionMatchesTotal: true, excludedWithServiceProtection: 0 });
  });

  it("keeps semantic identity mismatches out of automatic Keep", () => {
    const item = record("00000000-0000-4000-8000-000000000001", { qids: ["Q201"] });
    const semantic = {
      policyVersion: "2026-12-01.4-proposal",
      records: [{
        qid: "Q201",
        name: "Building-only record",
        outcome: "identity_mismatch",
        decision: "review",
        category: "other",
        evidenceUrls: ["https://example.org/building"],
        rationale: "Not an operating institution",
      }],
    };
    const relations = indexVenueRelationCounts([item.venueId], foreignKeys, []);
    const result = buildVenueEligibilityV4Manifest(
      { records: [item] },
      semantic,
      [{ venue_id: item.venueId, region: null, prefecture: null, city: null, has_dissolution_claim: false }],
      foreignKeys,
      relations,
      "2026-12-01T00:00:00.000Z",
    );
    expect(result.manifest.records[0]).toMatchObject({ decision: "review", reasonCode: "semantic_identity_mismatch" });
  });
});
