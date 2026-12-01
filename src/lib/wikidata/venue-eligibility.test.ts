import { describe, expect, it } from "vitest";
import { assessVenueEligibility, canAutoAcquireVenue } from "./venue-eligibility";

describe("Venue eligibility policy", () => {
  const completeNoRelations = { relationCounts: {}, relationCountsComplete: true };

  it("keeps explicit art-museum and gallery classes", () => {
    expect(assessVenueEligibility({ qids: ["Q1"], directTypeIds: ["Q207694"], discoveryRootIds: ["Q33506"] }))
      .toMatchObject({ decision: "keep", confidence: "high", reasonCode: "art_class" });
    expect(assessVenueEligibility({ qids: ["Q2"], directTypeIds: ["Q1007870"], discoveryRootIds: ["Q1007870"] }))
      .toMatchObject({ decision: "keep", reasonCode: "art_class" });
  });

  it("lets an art class win over a second non-art classification", () => {
    expect(assessVenueEligibility({ qids: ["Q3"], directTypeIds: ["Q3329412", "Q16735822"], discoveryRootIds: ["Q33506"] }))
      .toMatchObject({ decision: "keep", matchedClassIds: ["Q3329412"] });
  });

  it("excludes a clear non-art class only when no dependent relation exists", () => {
    expect(assessVenueEligibility({
      qids: ["Q10"],
      directTypeIds: ["Q43501"],
      discoveryRootIds: ["Q33506"],
      ...completeNoRelations,
    }))
      .toMatchObject({ decision: "exclude", reasonCode: "non_art_class" });
  });

  it("applies a versioned official-evidence override without weakening relation safety", () => {
    expect(assessVenueEligibility({
      qids: ["Q11224217"],
      directTypeIds: ["Q33506"],
      discoveryRootIds: ["Q33506"],
      ...completeNoRelations,
    }))
      .toMatchObject({ decision: "exclude", confidence: "high", reasonCode: "official_non_art_evidence" });
    expect(assessVenueEligibility({
      qids: ["Q11224217"],
      directTypeIds: ["Q33506"],
      discoveryRootIds: ["Q33506"],
      relationCounts: { exhibitionOccurrences: 1 },
      relationCountsComplete: true,
    })).toMatchObject({ decision: "review", confidence: "medium", reasonCode: "non_art_with_relations" });
  });

  it("sends clear non-art records with Works or Exhibition relations to review", () => {
    expect(assessVenueEligibility({
      qids: ["Q4"],
      directTypeIds: ["Q588140"],
      discoveryRootIds: ["Q33506"],
      relationCounts: { collectionHoldings: 1 },
      relationCountsComplete: true,
    })).toMatchObject({ decision: "review", reasonCode: "non_art_with_relations", hasRelations: true });
  });

  it("fails closed when exclusion relation evidence is absent or malformed", () => {
    expect(assessVenueEligibility({
      qids: ["Q10"],
      directTypeIds: ["Q43501"],
      discoveryRootIds: ["Q33506"],
    })).toMatchObject({ decision: "review", reasonCode: "unknown_relation_state" });
    expect(assessVenueEligibility({
      qids: ["Q10"],
      directTypeIds: ["Q43501"],
      discoveryRootIds: ["Q33506"],
      relationCounts: { "collection_holdings.venue_id": Number.NaN },
      relationCountsComplete: true,
    })).toMatchObject({ decision: "review", reasonCode: "unknown_relation_state" });
  });

  it("keeps independently verified art, design, craft, and photography classes", () => {
    for (const directTypeId of ["Q1200701", "Q111889841", "Q1575307", "Q26944969"]) {
      expect(assessVenueEligibility({
        qids: ["Q1"],
        directTypeIds: [directTypeId],
        discoveryRootIds: ["Q33506"],
      })).toMatchObject({ decision: "keep", reasonCode: "art_class" });
    }
  });

  it("uses official evidence for Tokyo National Museum and reviews mixed confectionery evidence", () => {
    expect(assessVenueEligibility({
      qids: ["Q653433"],
      directTypeIds: ["Q17431399"],
      discoveryRootIds: ["Q33506"],
    })).toMatchObject({ decision: "keep", reasonCode: "official_art_evidence" });
    expect(assessVenueEligibility({
      qids: ["Q104721114"],
      directTypeIds: ["Q5465500"],
      discoveryRootIds: ["Q33506"],
      ...completeNoRelations,
    })).toMatchObject({ decision: "review", reasonCode: "mixed_cultural_evidence" });
  });

  it("reviews cross-QID official-exclude and art-class conflicts", () => {
    expect(assessVenueEligibility({
      qids: ["Q11224217", "Q999"],
      directTypeIds: ["Q207694"],
      discoveryRootIds: ["Q33506"],
      ...completeNoRelations,
    })).toMatchObject({ decision: "review", reasonCode: "conflicting_identity_evidence" });
  });

  it("does not auto-decide defunct or broad museum records", () => {
    expect(assessVenueEligibility({ qids: ["Q5"], directTypeIds: ["Q123124127"], discoveryRootIds: ["Q33506"] }))
      .toMatchObject({ decision: "review", confidence: "medium", reasonCode: "historical_policy" });
    expect(assessVenueEligibility({ qids: ["Q6"], directTypeIds: ["Q33506"], discoveryRootIds: ["Q33506"] }))
      .toMatchObject({ decision: "review", confidence: "low", reasonCode: "broad_discovery_only" });
  });

  it("fails closed for future automatic acquisition", () => {
    expect(canAutoAcquireVenue({ qids: ["Q7"], directTypeIds: ["Q207694"], discoveryRootIds: ["Q33506"] }).allowed).toBe(true);
    expect(canAutoAcquireVenue({ qids: ["Q8"], directTypeIds: ["Q33506"], discoveryRootIds: ["Q33506"] }).allowed).toBe(false);
    expect(canAutoAcquireVenue({ qids: ["Q9"], directTypeIds: ["Q43501"], discoveryRootIds: ["Q33506"] }).allowed).toBe(false);
  });
});
