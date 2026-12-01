import { describe, expect, it } from "vitest";
import {
  buildVenueEligibilityV3Manifest,
  buildVenueRelationCountQuery,
  indexVenueRelationCounts,
} from "./audit-venue-precision-v3.mjs";

const base = {
  name_en: null,
  venue_type: "museum",
  publication_status: "draft",
  official_url: null,
  country_code: "JP",
  discovery_root_ids: ["Q33506"],
};

const foreignKeys = [
  { schema_name: "public", table_name: "collection_holdings", column_name: "venue_id" },
  { schema_name: "public", table_name: "source_records", column_name: "venue_id" },
];

function relations(ids, rows = []) {
  return indexVenueRelationCounts(ids, foreignKeys, rows);
}

describe("Venue precision v3 manifest", () => {
  it("partitions all rows, preserves history, and produces a stable checksum", () => {
    const rows = [
      { ...base, venue_id: "00000000-0000-4000-8000-000000000001", name: "Art", qids: ["Q1"], direct_type_ids: ["Q207694"] },
      { ...base, venue_id: "00000000-0000-4000-8000-000000000002", name: "Treasure", qids: ["Q2"], direct_type_ids: ["Q133269026"] },
      { ...base, venue_id: "00000000-0000-4000-8000-000000000003", name: "Restaurant", qids: ["Q3"], direct_type_ids: ["Q11707"] },
    ];
    const previous = rows.map((row) => ({ venueId: row.venue_id, decision: "keep" }));
    const first = buildVenueEligibilityV3Manifest(rows, previous, foreignKeys, relations(rows.map((row) => row.venue_id)), "2026-12-01T00:00:00.000Z");
    const second = buildVenueEligibilityV3Manifest([...rows].reverse(), previous, foreignKeys, relations(rows.map((row) => row.venue_id)), "2026-12-02T00:00:00.000Z");
    expect(first.summary.counts).toEqual({ keep: 1, exclude: 1, review: 1 });
    expect(first.summary.transitionMatrix.keep).toEqual({ keep: 1, exclude: 1, review: 1 });
    expect(first.summary.checksum).toBe(second.summary.checksum);
    expect(first.summary.integrity).toMatchObject({ partitionMatchesTotal: true, excludedWithServiceProtection: 0 });
  });

  it("does not exclude a non-art record with a protected relation", () => {
    const row = { ...base, venue_id: "00000000-0000-4000-8000-000000000001", name: "Restaurant", qids: ["Q3"], direct_type_ids: ["Q11707"] };
    const relationCounts = relations([row.venue_id], [
      { relation_key: "collection_holdings.venue_id", venue_id: row.venue_id, relation_count: 1 },
    ]);
    const result = buildVenueEligibilityV3Manifest([row], [{ venueId: row.venue_id, decision: "keep" }], foreignKeys, relationCounts, "2026-12-01T00:00:00.000Z");
    expect(result.manifest.records[0]).toMatchObject({ decision: "review", reasonCode: "non_art_with_relations" });
    expect(result.summary.integrity.excludedWithServiceProtection).toBe(0);
  });

  it("discovers every FK dynamically and keeps service and audit relations separate", () => {
    const query = buildVenueRelationCountQuery(foreignKeys);
    expect(query).toContain("from public.collection_holdings");
    expect(query).toContain("from public.source_records");
    const result = relations(["v1"], [
      { relation_key: "collection_holdings.venue_id", venue_id: "v1", relation_count: 2 },
      { relation_key: "source_records.venue_id", venue_id: "v1", relation_count: 1 },
    ]).get("v1");
    expect(result.serviceProtection).toEqual({ "collection_holdings.venue_id": 2 });
    expect(result.auditHistory).toEqual({ "source_records.venue_id": 1 });
  });
});
