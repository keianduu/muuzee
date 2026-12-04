import { describe, expect, it } from "vitest";
import { matchArtistMention } from "@/lib/artist-matching/mention";
import { chooseVenueResolution } from "@/lib/venue-resolution/shared";
import { buildResolutionOverview, clampResolutionBatchSize, isClearVenueCandidate, normalizeResolutionScope, venueFacilityEvidence } from "./worker";

describe("targeted master resolution policy", () => {
  it("uses a bounded production-friendly batch", () => {
    expect(clampResolutionBatchSize()).toBe(10);
    expect(clampResolutionBatchSize(0)).toBe(10);
    expect(clampResolutionBatchSize(500)).toBe(50);
  });

  it("requires both confidence and separation for a clear Venue candidate", () => {
    expect(isClearVenueCandidate([{ confidence: 0.9 }])).toBe(true);
    expect(isClearVenueCandidate([{ confidence: 0.9 }, { confidence: 0.72 }])).toBe(true);
    expect(isClearVenueCandidate([{ confidence: 0.9 }, { confidence: 0.8 }])).toBe(false);
    expect(isClearVenueCandidate([{ confidence: 0.84 }])).toBe(false);
  });

  it("reuses one exact Venue Master and stops on duplicate exact identities", () => {
    const one = chooseVenueResolution({ sourceName: "宇都宮美術館" }, [{ id: "v1", name: "宇都宮美術館", nameEn: null, address: null, keyType: "name" }]);
    expect(one).toMatchObject({ status: "resolved", matchMethod: "japanese_normalized_exact" });
    const many = chooseVenueResolution({ sourceName: "Museum X" }, [
      { id: "v1", name: "Museum X", nameEn: null, address: null, keyType: "name" },
      { id: "v2", name: "Museum X", nameEn: null, address: null, keyType: "name" },
    ]);
    expect(many.status).toBe("ambiguous");
  });

  it("matches Artist aliases exactly without partial inference", () => {
    const artists = [{ id: "a1", name: "草間彌生", name_en: "Yayoi Kusama", aliases: ["草間弥生"] }];
    expect(matchArtistMention("草間弥生", artists).status).toBe("matched");
    expect(matchArtistMention("草間", artists).status).toBe("unmatched");
  });

  it("does not infer an Artist from a partial name", () => {
    const artists = [
      { id: "a1", name: "田中一光", name_en: "Ikko Tanaka", aliases: [] },
      { id: "a2", name: "田中敦子", name_en: "Atsuko Tanaka", aliases: [] },
    ];
    expect(matchArtistMention("田中", artists).status).toBe("unmatched");
  });

  it("counts the full active overview before bounding diagnostic items", () => {
    const rows = Array.from({ length: 101 }, (_, index) => ({ entity_type: "venue" as const, resolution_status: "failed", id: `failed-${index}` }));
    rows.push({ entity_type: "venue", resolution_status: "ambiguous", id: "human-gate" });
    const overview = buildResolutionOverview(rows);

    expect(overview.counts.venueFailed).toBe(101);
    expect(overview.counts.venueAmbiguous).toBe(1);
    expect(overview.items).toHaveLength(1);
    expect(overview.items[0].id).toBe("human-gate");
  });

  it("keeps an explicit invalid or empty scope empty instead of expanding to backlog", () => {
    expect(normalizeResolutionScope(undefined)).toEqual({ explicit: false, ids: [] });
    expect(normalizeResolutionScope([])).toEqual({ explicit: true, ids: [] });
    expect(normalizeResolutionScope(["not-a-uuid", "00000000-0000-4000-8000-000000000001"]))
      .toEqual({ explicit: true, ids: ["00000000-0000-4000-8000-000000000001"] });
  });

  it("does not truncate a scoped handoff above the worker batch size", () => {
    const ids = Array.from({ length: 75 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
    expect(normalizeResolutionScope(ids).ids).toHaveLength(75);
  });

  it("derives auditable current facility evidence from an exact Exhibition source identity", () => {
    const future = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const evidence = venueFacilityEvidence({
      source_venue_name: "テスト美術館 本館",
      source_records: { raw_payload: { id: "fixture", common: { title: "展覧会", location: ["テスト美術館 本館"], temporal: [future, future], linkUrl: "https://source.example/exhibition" }, "exhib-ホームページ-u": "https://museum.example/exhibition" } },
    }, { labelJa: "テスト美術館 本館", labelEn: null, aliases: [], officialUrl: "https://museum.example/" });
    expect(evidence).toMatchObject({ identityResult: "confirmed", relevanceResult: "eligible", activityResult: "active" });
    expect(evidence.evidenceUrls).toEqual(expect.arrayContaining(["https://source.example/exhibition", "https://museum.example/"]));
  });
});
