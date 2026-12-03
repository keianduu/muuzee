import { describe, expect, it } from "vitest";
import { assessVenueEligibilityV3, canAutoAcquireVenueV3 } from "./venue-eligibility-v3";

const noRelations = { relationCounts: {}, relationCountsComplete: true };

describe("Venue eligibility v3 proposal", () => {
  it("keeps core Japanese art facilities", () => {
    for (const directTypeId of ["Q207694", "Q1007870", "Q108860927", "Q26944969", "Q1575307"]) {
      expect(assessVenueEligibilityV3({
        qids: ["Q1"], directTypeIds: [directTypeId], discoveryRootIds: ["Q33506"], countryCode: "JP", ...noRelations,
      })).toMatchObject({ decision: "keep", reasonCode: "core_art_class", geographicScope: "japan" });
    }
  });

  it("no longer treats archaeological museums or treasure halls as unconditional art", () => {
    expect(assessVenueEligibilityV3({
      qids: ["Q2"], directTypeIds: ["Q3329412"], discoveryRootIds: ["Q33506"], countryCode: "JP", ...noRelations,
    })).toMatchObject({ decision: "review", facilityCategory: "archaeology_history", reasonCode: "boundary_category_requires_evidence" });
    expect(assessVenueEligibilityV3({
      qids: ["Q3"], directTypeIds: ["Q133269026"], discoveryRootIds: ["Q33506"], countryCode: "JP", ...noRelations,
    })).toMatchObject({ decision: "review", facilityCategory: "treasure_hall", reasonCode: "boundary_category_requires_evidence" });
  });

  it("reviews mixed art and non-art classifications instead of letting art win", () => {
    expect(assessVenueEligibilityV3({
      qids: ["Q4"], directTypeIds: ["Q207694", "Q61906224"], discoveryRootIds: ["Q1007870"], countryCode: "JP", ...noRelations,
    })).toMatchObject({ decision: "review", reasonCode: "mixed_class_conflict" });
  });

  it("classifies Chikuyotei from official evidence without mistaking it for an identity mismatch", () => {
    expect(assessVenueEligibilityV3({
      qids: ["Q18337304"],
      directTypeIds: ["Q1007870", "Q18534542", "Q61906224"],
      discoveryRootIds: ["Q1007870"],
      countryCode: "JP",
      ...noRelations,
    })).toMatchObject({
      decision: "exclude",
      facilityCategory: "restaurant_commercial",
      reasonCode: "official_non_art_evidence",
      identityEvidence: "official_facility",
    });
  });

  it("preserves relation safety for non-art and official exclusions", () => {
    expect(assessVenueEligibilityV3({
      qids: ["Q18337304"], directTypeIds: ["Q61906224"], discoveryRootIds: ["Q1007870"], countryCode: "JP",
      relationCounts: { "collection_holdings.venue_id": 1 }, relationCountsComplete: true,
    })).toMatchObject({ decision: "review", reasonCode: "non_art_with_relations", hasRelations: true });
    expect(assessVenueEligibilityV3({
      qids: ["Q5"], directTypeIds: ["Q11707"], discoveryRootIds: ["Q33506"], countryCode: "JP",
    })).toMatchObject({ decision: "review", reasonCode: "unknown_relation_state" });
  });

  it("separates Japanese discovery from a curated overseas seed", () => {
    expect(assessVenueEligibilityV3({
      qids: ["Q188740"], directTypeIds: ["Q207694"], discoveryRootIds: ["Q33506"], countryCode: "US", ...noRelations,
    })).toMatchObject({ decision: "keep", reasonCode: "overseas_curated_seed", geographicScope: "overseas_curated" });
    expect(assessVenueEligibilityV3({
      qids: ["Q999"], directTypeIds: ["Q207694"], discoveryRootIds: ["Q33506"], countryCode: "US", ...noRelations,
    })).toMatchObject({ decision: "review", reasonCode: "overseas_outside_curated_scope" });
    expect(assessVenueEligibilityV3({
      qids: ["Q999"], directTypeIds: ["Q207694"], discoveryRootIds: ["Q33506"], ...noRelations,
    })).toMatchObject({ decision: "review", reasonCode: "unknown_geographic_scope" });
  });

  it("preserves an explicit Human override as distinct evidence", () => {
    expect(assessVenueEligibilityV3({
      qids: ["Q6"], directTypeIds: ["Q3329412"], discoveryRootIds: ["Q33506"], countryCode: "JP", ...noRelations,
      humanOverride: { decision: "keep", evidenceUrls: ["https://museum.example.jp/collection"] },
    })).toMatchObject({ decision: "keep", reasonCode: "explicit_human_override", confidence: "high" });
  });

  it("promotes a boundary-class Japanese facility only with independent official art evidence", () => {
    expect(assessVenueEligibilityV3({
      qids: ["Q1359908"], directTypeIds: ["Q4409567"], discoveryRootIds: ["Q33506"], countryCode: "JP", ...noRelations,
      officialArtEvidence: { evidenceUrls: ["https://www.momat.go.jp/"], matchBasis: "qid" },
    })).toMatchObject({ decision: "keep", reasonCode: "official_art_evidence", relevanceEvidence: "official_facility" });
  });

  it("fails closed for automatic acquisition", () => {
    expect(canAutoAcquireVenueV3({
      qids: ["Q7"], directTypeIds: ["Q207694"], discoveryRootIds: ["Q33506"], countryCode: "JP", ...noRelations,
    }).allowed).toBe(true);
    expect(canAutoAcquireVenueV3({
      qids: ["Q8"], directTypeIds: ["Q133269026"], discoveryRootIds: ["Q33506"], countryCode: "JP", ...noRelations,
    }).allowed).toBe(false);
  });

  it("routes facility-level identity, relevance, and current-operation defects to Review without QID allowlists", () => {
    const base = {
      qids: ["Q900"], directTypeIds: ["Q207694"], discoveryRootIds: ["Q33506"], countryCode: "JP", ...noRelations,
    };
    const evidenceUrls = ["https://operator.example.test/facility"];
    expect(assessVenueEligibilityV3({
      ...base,
      facilityEvidence: { identityResult: "umbrella_or_non_facility", relevanceResult: "eligible", activityResult: "active", evidenceUrls },
    })).toMatchObject({ decision: "review", reasonCode: "non_facility_or_umbrella" });
    expect(assessVenueEligibilityV3({
      ...base,
      facilityEvidence: { identityResult: "confirmed", relevanceResult: "tourism_attraction", activityResult: "active", evidenceUrls },
    })).toMatchObject({ decision: "review", reasonCode: "tourism_attraction_or_ineligible" });
    expect(assessVenueEligibilityV3({
      ...base,
      facilityEvidence: { identityResult: "confirmed", relevanceResult: "eligible", activityResult: "closed", evidenceUrls },
    })).toMatchObject({ decision: "review", reasonCode: "permanent_closure" });
    expect(assessVenueEligibilityV3({
      ...base,
      facilityEvidence: { identityResult: "confirmed", relevanceResult: "eligible", activityResult: "ended", evidenceUrls },
    })).toMatchObject({ decision: "review", reasonCode: "activity_ended" });
    expect(assessVenueEligibilityV3({
      ...base,
      facilityEvidence: { identityResult: "confirmed", relevanceResult: "eligible", activityResult: "unknown", evidenceUrls },
    })).toMatchObject({ decision: "review", reasonCode: "current_operation_unconfirmed" });
  });

  it("accepts current or explicitly bounded temporary operation only with complete facility-level evidence", () => {
    for (const activityResult of ["active", "temporary_closed"] as const) {
      expect(assessVenueEligibilityV3({
        qids: ["Q901"], directTypeIds: ["Q207694"], discoveryRootIds: ["Q33506"], countryCode: "JP", ...noRelations,
        facilityEvidence: {
          identityResult: "confirmed",
          relevanceResult: "eligible",
          activityResult,
          evidenceUrls: ["https://operator.example.test/current-operation"],
        },
      })).toMatchObject({ decision: "keep", reasonCode: "official_art_evidence" });
    }
  });
});
