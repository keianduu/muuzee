import { describe, expect, it } from "vitest";
import { buildVenueEligibilityV7Manifest } from "./build-venue-precision-v7.mjs";

const relationImpact = { hasServiceProtection: false };
const base = { name: "Venue", nameEn: null, venueType: "museum", publicationStatus: "draft", officialUrl: "https://example.test", countryCode: "JP", directTypeIds: [], discoveryRootIds: [], previousDecision: "keep", transition: "keep->keep", transitionReason: "core_art_class", facilityCategory: "art_museum", identityEvidence: "official_facility", relevanceEvidence: "official_facility", activityEvidence: "official_url_present", confidence: "high", reasonCode: "core_art_class", matchedClassIds: [], evidenceUrls: [], geographicScope: "japan", relationStateComplete: true, relationCounts: { all: {}, serviceProtection: {}, auditHistory: {} }, relationImpact };

describe("Venue precision v7 manifest", () => {
  it("moves multiple official closure records to review", () => {
    const records = Array.from({ length: 4_946 }, (_, index) => ({ ...base, venueId: String(index), qids: [`Q${index}`], decision: index < 3 ? "keep" : "review", previousDecision: index < 3 ? "keep" : "review" }));
    const v6 = { records, foreignKeys: Array.from({ length: 24 }, (_, index) => ({ table_name: `t${index}`, column_name: "venue_id" })) };
    const v2 = { records: records.map(({ venueId, decision }) => ({ venueId, decision })) };
    const review = { policyVersion: "2026-12-01.7-proposal", records: [{ qid: "Q1", category: "historical_closed", evidenceUrls: ["https://example.test/1"] }, { qid: "Q2", category: "historical_closed", evidenceUrls: ["https://example.test/2"] }] };
    const result = buildVenueEligibilityV7Manifest(v6, v2, review, "2026-12-01T00:00:00.000Z");
    expect(result.summary.counts).toEqual({ keep: 1, review: 4_945, exclude: 0 });
    expect(result.manifest.records.filter((record) => record.reasonCode === "semantic_historical_signal")).toHaveLength(2);
  });
});
