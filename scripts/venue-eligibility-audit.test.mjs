import { describe, expect, it } from "vitest";
import { buildVenueEligibilityManifest, reassessWorkReviewCandidates } from "./audit-venue-eligibility.mjs";

const base = {
  name_en: null,
  venue_type: "museum",
  publication_status: "draft",
  official_url: null,
  discovery_root_ids: ["Q33506"],
  collection_holdings: 0,
  work_presentations: 0,
  work_candidates: 0,
  exhibition_occurrences: 0,
  media_assets: 0,
  personal_actions: 0,
};

describe("Venue eligibility manifest", () => {
  it("partitions every Canonical exactly once and produces a stable checksum", () => {
    const rows = [
      { ...base, venue_id: "00000000-0000-4000-8000-000000000001", name: "Art", qids: ["Q1"], direct_type_ids: ["Q207694"] },
      { ...base, venue_id: "00000000-0000-4000-8000-000000000002", name: "Zoo", qids: ["Q2"], direct_type_ids: ["Q43501"] },
      { ...base, venue_id: "00000000-0000-4000-8000-000000000003", name: "Museum", qids: ["Q3"], direct_type_ids: ["Q33506"] },
    ];
    const benchmark = { expectedKeep: [{ qid: "Q1", name: "Art", evidenceUrl: "https://example.com" }], expectedCoverage: [] };
    const first = buildVenueEligibilityManifest(rows, benchmark, "2026-12-01T00:00:00.000Z");
    const second = buildVenueEligibilityManifest([...rows].reverse(), benchmark, "2026-12-02T00:00:00.000Z");
    expect(first.summary.counts).toEqual({ keep: 1, exclude: 1, review: 1 });
    expect(first.summary.integrity).toEqual({ duplicateVenueIds: 0, missingDecisions: 0, partitionMatchesTotal: true });
    expect(first.summary.checksum).toBe(second.summary.checksum);
  });

  it("fails for duplicate Canonical IDs", () => {
    const row = { ...base, venue_id: "00000000-0000-4000-8000-000000000001", name: "Art", qids: ["Q1"], direct_type_ids: ["Q207694"] };
    expect(() => buildVenueEligibilityManifest([row, row], { expectedKeep: [], expectedCoverage: [] }, "2026-12-01T00:00:00.000Z"))
      .toThrow("duplicate Canonical IDs");
  });

  it("reassesses unresolved Works without mutating or auto-linking", () => {
    const result = reassessWorkReviewCandidates([
      { candidate_id: "a", source_venue_name: "  Art　Museum " },
      { candidate_id: "b", source_venue_name: "Unknown" },
    ], [{ venueId: "v1", name: "Art Museum", nameEn: null, decision: "keep" }]);
    expect(result.counts).toEqual({ eligible_for_separate_exact_match_review: 1, no_exact_name: 1 });
    expect(result.records[0].exactVenueMatches).toEqual([{ venueId: "v1", name: "Art Museum", decision: "keep" }]);
  });
});
