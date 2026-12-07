import { describe, expect, it } from "vitest";
import { buildVenueImageIdentityCorrectionSql } from "./image-identity-correction";

function input() {
  return {
    venueId: "013f5846-b98f-4888-98d5-828f589a9534",
    venueName: "Whitney Museum of American Art",
    venueOfficialUrl: "https://whitney.org/",
    wrongQid: "Q1065207",
    correctQid: "Q639791",
    wrongMatchCandidateId: "185b4066-e7b6-42d5-a1ff-8e3dde0ab3f3",
    wrongImageCandidateId: "3a861500-6935-409f-bdc0-e44732f87268",
    wrongImageFileTitle: "File:Thomas Richards.jpg",
    correctEntity: { labels: { en: { value: "Whitney Museum of American Art" } } },
    correctLabelJa: "ホイットニー美術館",
    correctLabelEn: "Whitney Museum of American Art",
    correctOfficialUrl: "https://whitney.org/",
    correctLatitude: 40.739588,
    correctLongitude: -74.008863,
    correctImageFileTitle: "Whitney Museum.jpg",
    candidates: [{
      qid: "Q639791",
      fileTitle: "File:Whitney Museum.jpg",
      imageUrl: "https://upload.wikimedia.org/whitney.jpg",
      thumbnailUrl: "https://upload.wikimedia.org/whitney-thumb.jpg",
      sourceUrl: "https://commons.wikimedia.org/wiki/File:Whitney_Museum.jpg",
      author: "Author",
      credit: "Credit",
      licenseShortName: "CC BY 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      usageTerms: "Attribution",
      venueName: "Whitney Museum of American Art",
      discoverySource: "wikidata_p18" as const,
      raw: { query: { pages: {} } },
      checksum: "a".repeat(64),
    }],
    expectedVenueCount: 4_974,
    expectedKeepCount: 599,
    policyVersion: "2026-12-03.10",
    eligibilityChecksum: "b".repeat(64),
  };
}

describe("Venue image identity correction artifact", () => {
  it("builds one guarded transaction that preserves Canonical and audit history", () => {
    const sql = buildVenueImageIdentityCorrectionSql(input());
    expect(sql).toContain("begin;");
    expect(sql).toContain("commit;");
    expect(sql).toContain("Venue identity correction global baseline mismatch");
    expect(sql).not.toContain("expected_keep");
    expect(sql).toContain("Correct QID is owned by another Canonical");
    expect(sql).toContain("status = 'rejected'");
    expect(sql).toContain("review_status = 'rejected', is_active = false");
    expect(sql).toContain("'unreviewed', 'needs_review', true");
    expect(sql).toContain("Venue identity correction crossed the approved mutation boundary");
    expect(sql).not.toMatch(/delete\s+from/i);
    expect(sql).not.toMatch(/update\s+public\.source_image_candidates\s+set\s+rights_status/i);
    expect(sql).not.toMatch(/values\s*\([^)]*'approved'[^)]*\)/i);
    expect(sql).not.toMatch(/insert\s+into\s+public\.media_assets/i);
    expect(sql).not.toMatch(/update\s+public\.media_assets/i);
  });

  it("rejects out-of-scope Candidate identities before producing SQL", () => {
    const invalid = input();
    invalid.candidates[0].qid = "Q1065207";
    expect(() => buildVenueImageIdentityCorrectionSql(invalid)).toThrow("Candidate QID mismatch");
  });

  it("keeps targeted rediscovery bounded to at most three Candidates", () => {
    const invalid = input();
    invalid.candidates = Array.from({ length: 4 }, (_, index) => ({
      ...invalid.candidates[0],
      fileTitle: `File:Whitney ${index}.jpg`,
    }));
    expect(() => buildVenueImageIdentityCorrectionSql(invalid)).toThrow("1 to 3 bounded Candidates");
  });
});
