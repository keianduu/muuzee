import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  mutationWindow,
  normalizeVenueSearchKey,
  validateVenueBasicAcquisitionManifest,
  validateVenueBasicTarget,
  venueCreationEventKey,
  venuePromotionEventKey,
  VENUE_BASIC_ACQUISITION_CHECKSUM,
} from "./lib/venue-basic-acquisition.mjs";

const manifest = JSON.parse(readFileSync("data/venue-coverage/venue-acquisition-manifest.v2.json", "utf8"));

describe("Order 344.25 Venue acquisition runtime boundary", () => {
  it("pins the immutable execution manifest and partition", () => {
    expect(validateVenueBasicAcquisitionManifest(manifest)).toEqual({
      new_draft_acquisition: 28,
      existing_review_to_keep: 2,
      existing_keep_reuse: 4,
      deferred_ambiguous: 1,
      no_acquisition: 2,
    });
    expect(manifest.manifestChecksum).toBe(VENUE_BASIC_ACQUISITION_CHECKSUM);
  });

  it("bounds mutation windows to the 30 approved mutating records", () => {
    const first = mutationWindow(manifest, 0, 5);
    const rest = mutationWindow(manifest, 5, 25);
    expect(first).toHaveLength(5);
    expect(rest).toHaveLength(25);
    expect(new Set([...first, ...rest].map((record) => record.candidateId)).size).toBe(30);
    expect([...first, ...rest].every((record) => ["new_draft_acquisition", "existing_review_to_keep"].includes(record.classification))).toBe(true);
    expect(() => mutationWindow(manifest, 0, 31)).toThrow(/1 to 30/);
  });

  it("uses deterministic, checksum-bound event keys for resume", () => {
    const create = manifest.records.find((record) => record.classification === "new_draft_acquisition");
    const promote = manifest.records.find((record) => record.classification === "existing_review_to_keep");
    expect(venueCreationEventKey(manifest, create)).toContain(`${manifest.manifestChecksum}:create:${create.candidateId}`);
    expect(venuePromotionEventKey(manifest, promote)).toContain(`${manifest.manifestChecksum}:promote:${promote.candidateId}`);
  });

  it("fails closed on wrong remote targets", () => {
    expect(validateVenueBasicTarget({ target: "prod", supabaseUrl: "https://lqinmolonctddovltujy.supabase.co", apply: true })).toBe("lqinmolonctddovltujy.supabase.co");
    expect(validateVenueBasicTarget({ target: "stg", supabaseUrl: "https://steibqgeoqcsfsafaqcv.supabase.co", apply: true })).toBe("steibqgeoqcsfsafaqcv.supabase.co");
    expect(() => validateVenueBasicTarget({ target: "prod", supabaseUrl: "https://steibqgeoqcsfsafaqcv.supabase.co", apply: true })).toThrow(/Exact Production/);
    expect(() => validateVenueBasicTarget({ target: "local", supabaseUrl: "https://lqinmolonctddovltujy.supabase.co", apply: false })).toThrow(/loopback/);
  });

  it("matches the DB resolver normalization contract", () => {
    expect(normalizeVenueSearchKey("  Ｍ＋   Museum  ")).toBe("m+ museum");
    expect(normalizeVenueSearchKey("   ")).toBeNull();
  });
});
