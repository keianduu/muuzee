import { describe, expect, it } from "vitest";
import type { SourceImageCandidateRow } from "./types";
import { assessImageCandidateRights } from "./image-rights-advisory";

function candidate(license: string | null, extra: Partial<SourceImageCandidateRow> = {}): SourceImageCandidateRow {
  return {
    id: "candidate", image_url: "https://upload.wikimedia.org/a.jpg", thumbnail_url: null,
    provider: "wikimedia_commons", stable_identifier: "File:A.jpg", source_url: "https://commons.wikimedia.org/wiki/File:A.jpg",
    author: "Author", credit: "Credit", license_short_name: license, license_url: "https://license.example",
    usage_terms: null, rights_status: "needs_review", candidate_entity_id: "Q1", candidate_entity_label: "Fixture",
    candidate_match_confidence: 1, candidate_match_threshold: 1, candidate_kind: "image", discovery_source: "wikidata_p18",
    contents_rights_type: null, contents_access: null, review_status: "unreviewed", is_active: true,
    ...extra,
  };
}

describe("image Rights pre-assessment", () => {
  it("classifies permissive, conditional, unknown, and unusable evidence without approving Rights", () => {
    expect(assessImageCandidateRights(candidate("CC0")).assessmentClass).toBe("A");
    expect(assessImageCandidateRights(candidate("CC BY-SA 4.0")).assessmentClass).toBe("B");
    expect(assessImageCandidateRights(candidate(null)).assessmentClass).toBe("C");
    expect(assessImageCandidateRights(candidate("CC0", { rights_status: "rejected" })).assessmentClass).toBe("D");
  });

  it("keeps structured source, license, attribution, expiry, and evidence URL", () => {
    const result = assessImageCandidateRights(candidate("CC BY 4.0", { valid_until: "2099-12-31", attribution_requirement: "required" }));
    expect(result.evidence).toMatchObject({
      originalSource: "wikimedia_commons",
      licenseIdentifier: "CC BY 4.0",
      author: "Author",
      credit: "Credit",
      attribution: "required",
      expiration: "2099-12-31",
      evidenceUrl: "https://commons.wikimedia.org/wiki/File:A.jpg",
    });
    expect(result).not.toHaveProperty("rights_status", "approved");
  });
});
