import { describe, expect, it } from "vitest";
import { buildVenueEligibilityV6Manifest } from "./build-venue-precision-v6.mjs";

const relationImpact = { hasServiceProtection: false, hasAuditHistory: false, serviceProtectionTotal: 0, auditHistoryTotal: 0 };

function record(venueId, qid, decision = "keep") {
  return {
    venueId,
    qids: [qid],
    name: `Venue ${venueId}`,
    nameEn: null,
    venueType: "museum",
    publicationStatus: "draft",
    officialUrl: "https://museum.example.jp/",
    countryCode: "JP",
    directTypeIds: ["Q207694"],
    discoveryRootIds: ["Q33506"],
    previousDecision: decision,
    decision,
    transition: `${decision}->${decision}`,
    transitionReason: "core_art_class",
    facilityCategory: "art_museum",
    identityEvidence: "wikidata_saved_payload",
    relevanceEvidence: "wikidata_saved_payload",
    activityEvidence: "official_url_present",
    confidence: "high",
    reasonCode: "core_art_class",
    matchedClassIds: ["Q207694"],
    evidenceUrls: [],
    geographicScope: "japan",
    relationStateComplete: true,
    relationCounts: { all: {}, serviceProtection: {}, auditHistory: {} },
    relationImpact,
  };
}

describe("Venue precision v6 manifest", () => {
  it("moves official closure evidence to review without changing unrelated records", () => {
    const records = [record("1", "Q1"), record("2", "Q2")];
    const padding = Array.from({ length: 4_944 }, (_, index) => record(`p-${index}`, `P${index}`, "review"));
    const v5 = { records: [...records, ...padding], foreignKeys: Array.from({ length: 24 }, (_, index) => ({ table_name: `t${index}`, column_name: "venue_id" })) };
    const v2 = { records: v5.records.map((record) => ({ venueId: record.venueId, decision: record.decision })) };
    const review = { policyVersion: "2026-12-01.6-proposal", records: [{ qid: "Q2", decision: "review", category: "historical_closed", evidenceUrls: ["https://example.test/closure"] }] };
    const result = buildVenueEligibilityV6Manifest(v5, v2, review, "2026-12-01T00:00:00.000Z");
    expect(result.manifest.records.find((record) => record.venueId === "1").decision).toBe("keep");
    expect(result.manifest.records.find((record) => record.venueId === "2")).toMatchObject({ decision: "review", reasonCode: "semantic_historical_signal", activityEvidence: "official_closure_notice" });
    expect(result.summary.counts).toEqual({ keep: 1, review: 4_945, exclude: 0 });
  });
});
