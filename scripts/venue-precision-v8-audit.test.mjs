import { describe, expect, it } from "vitest";
import { buildVenueEligibilityV8Manifest } from "./build-venue-precision-v8.mjs";

const relationImpact = { hasServiceProtection: false, hasAuditHistory: false, serviceProtectionTotal: 0, auditHistoryTotal: 0 };
const base = { name: "Venue", nameEn: null, venueType: "museum", publicationStatus: "draft", officialUrl: "https://example.test", countryCode: "JP", directTypeIds: [], discoveryRootIds: [], previousDecision: "keep", transition: "keep->keep", transitionReason: "core_art_class", facilityCategory: "art_museum", identityEvidence: "official_facility", relevanceEvidence: "official_facility", activityEvidence: "official_url_present", confidence: "high", reasonCode: "core_art_class", matchedClassIds: [], evidenceUrls: [], geographicScope: "japan", relationStateComplete: true, relationCounts: { all: {}, serviceProtection: {}, auditHistory: {} }, relationImpact };

describe("Venue precision v8 manifest", () => {
  it("restores exact-QID official benchmark evidence and then isolates semantic defects", () => {
    const records = Array.from({ length: 4_946 }, (_, index) => ({ ...base, venueId: String(index), qids: [`Q${index}`], decision: index < 2 ? "review" : "keep" }));
    const v7 = { records, foreignKeys: Array.from({ length: 24 }, (_, index) => ({ table_name: index === 23 ? "venue_eligibility_decisions" : `t${index}`, column_name: "venue_id" })), samplingMetadata: [] };
    const v2 = { records: records.map(({ venueId, decision }) => ({ venueId, decision })) };
    const benchmark = { japan: [{ qid: "Q0", name: "Major", evidenceUrl: "https://official.test" }] };
    const corrections = { policyVersion: "2026-12-03.8-proposal", records: [{ qid: "Q2", outcome: "verified_false", category: "historical_closed", evidenceUrls: ["https://closure.test"] }] };
    const result = buildVenueEligibilityV8Manifest(v7, v2, benchmark, corrections, "2026-12-03T00:00:00Z");
    expect(result.summary.counts).toEqual({ keep: 4_944, review: 2, exclude: 0 });
    expect(result.summary.restoredByOfficialBenchmark).toHaveLength(1);
    expect(result.summary.isolatedBySemanticAdjudication).toHaveLength(1);
    expect(result.manifest.records.find((record) => record.qids.includes("Q0"))?.reasonCode).toBe("official_benchmark_eligibility_evidence");
    expect(result.manifest.records.find((record) => record.qids.includes("Q2"))?.decision).toBe("review");
  });
});
