import { describe, expect, it } from "vitest";
import {
  buildVenueEligibilityManifest,
  buildVenueRelationCountQuery,
  indexVenueRelationCounts,
  reassessWorkReviewCandidates,
} from "./audit-venue-eligibility.mjs";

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
    const benchmark = {
      expectedKeep: [{ qid: "Q1", name: "Art", evidenceUrl: "https://example.com" }],
      expectedExclude: [{ qid: "Q2", name: "Zoo", evidenceUrl: "https://example.com/zoo" }],
      expectedCoverage: [],
    };
    const first = buildVenueEligibilityManifest(rows, benchmark, "2026-12-01T00:00:00.000Z");
    const second = buildVenueEligibilityManifest([...rows].reverse(), benchmark, "2026-12-02T00:00:00.000Z");
    expect(first.summary.counts).toEqual({ keep: 1, exclude: 1, review: 1 });
    expect(first.summary.integrity).toMatchObject({
      duplicateVenueIds: 0,
      missingDecisions: 0,
      incompleteRelationStates: 0,
      partitionMatchesTotal: true,
      excludedWithServiceProtection: 0,
    });
    expect(first.summary.checksum).toBe(second.summary.checksum);
  });

  it("fails for duplicate Canonical IDs", () => {
    const row = { ...base, venue_id: "00000000-0000-4000-8000-000000000001", name: "Art", qids: ["Q1"], direct_type_ids: ["Q207694"] };
    expect(() => buildVenueEligibilityManifest(
      [row, row],
      { expectedKeep: [], expectedExclude: [], expectedCoverage: [] },
      "2026-12-01T00:00:00.000Z",
    ))
      .toThrow("duplicate Canonical IDs");
  });

  it("counts every discovered Venue FK and separates service protection from audit history", () => {
    const foreignKeys = [
      { schema_name: "public", table_name: "collection_holdings", column_name: "venue_id" },
      { schema_name: "public", table_name: "source_records", column_name: "venue_id" },
    ];
    const query = buildVenueRelationCountQuery(foreignKeys);
    expect(query).toContain("from public.collection_holdings");
    expect(query).toContain("from public.source_records");
    const counts = indexVenueRelationCounts(["v1", "v2"], foreignKeys, [
      { relation_key: "collection_holdings.venue_id", venue_id: "v1", relation_count: 2 },
      { relation_key: "source_records.venue_id", venue_id: "v1", relation_count: 1 },
    ]);
    expect(counts.get("v1")).toEqual({
      all: { "collection_holdings.venue_id": 2, "source_records.venue_id": 1 },
      serviceProtection: { "collection_holdings.venue_id": 2 },
      auditHistory: { "source_records.venue_id": 1 },
    });
    expect(counts.get("v2")?.all).toEqual({
      "collection_holdings.venue_id": 0,
      "source_records.venue_id": 0,
    });
  });

  it("records the v1 to v2 transition matrix without changing checksum by generated time", () => {
    const rows = [
      { ...base, venue_id: "00000000-0000-4000-8000-000000000001", name: "Design", qids: ["Q1"], direct_type_ids: ["Q1200701"] },
      { ...base, venue_id: "00000000-0000-4000-8000-000000000002", name: "Zoo", qids: ["Q2"], direct_type_ids: ["Q43501"] },
    ];
    const benchmark = { expectedKeep: [], expectedExclude: [], expectedCoverage: [] };
    const previousRecords = [
      { venueId: rows[0].venue_id, decision: "review" },
      { venueId: rows[1].venue_id, decision: "exclude" },
    ];
    const result = buildVenueEligibilityManifest(rows, benchmark, "2026-12-01T00:00:00.000Z", { previousRecords });
    expect(result.summary.transitionMatrix).toMatchObject({
      review: { keep: 1 },
      exclude: { exclude: 1 },
    });
    expect(result.summary.changedFromPrevious).toBe(1);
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
