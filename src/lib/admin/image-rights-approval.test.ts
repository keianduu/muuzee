import { describe, expect, it } from "vitest";
import { assertBulkCandidateRightsApproval, candidateRightsEvidenceFingerprint, type CandidateRightsApprovalRow } from "./image-rights-approval";
import { IMAGE_MANAGEMENT_POLICY_VERSION } from "./image-management-transition";

function candidate(extra: Partial<CandidateRightsApprovalRow> = {}): CandidateRightsApprovalRow {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    image_url: "https://upload.wikimedia.org/a.jpg",
    thumbnail_url: null,
    provider: "wikimedia_commons",
    stable_identifier: "File:A.jpg",
    source_url: "https://commons.wikimedia.org/wiki/File:A.jpg",
    author: "Author",
    credit: "Credit",
    license_short_name: "CC0",
    license_url: "https://creativecommons.org/publicdomain/zero/1.0/",
    usage_terms: "CC0",
    rights_status: "needs_review",
    candidate_entity_id: "Q1",
    candidate_entity_label: "Fixture",
    candidate_match_confidence: 1,
    candidate_match_threshold: 1,
    candidate_kind: "image",
    discovery_source: "wikidata_p18",
    contents_rights_type: null,
    contents_access: null,
    review_status: "unreviewed",
    is_active: true,
    source_records: { venue_id: "22222222-2222-4222-8222-222222222222", artist_id: null, work_id: null, exhibition_id: null },
    ...extra,
  };
}

function approvalInput(row: CandidateRightsApprovalRow) {
  return {
    entity: "venues" as const,
    ownerId: "22222222-2222-4222-8222-222222222222",
    policyVersion: IMAGE_MANAGEMENT_POLICY_VERSION,
    candidates: [row],
    expectedEvidence: [{ candidateId: row.id, fingerprint: candidateRightsEvidenceFingerprint(row) }],
  };
}

describe("bulk Candidate Rights approval boundary", () => {
  it("accepts only a current class A snapshot for one exact owner", () => {
    const row = candidate();
    expect(assertBulkCandidateRightsApproval(approvalInput(row))).toMatchObject({
      ownerId: "22222222-2222-4222-8222-222222222222",
      assessmentClass: "A",
      scopeSize: 1,
    });
  });

  it("fails closed for stale evidence, policy mismatch, B/C/D, and ownership mismatch", () => {
    const row = candidate();
    expect(() => assertBulkCandidateRightsApproval({ ...approvalInput(row), expectedEvidence: [{ candidateId: row.id, fingerprint: "stale" }] })).toThrow(/表示時から変更/);
    expect(() => assertBulkCandidateRightsApproval({ ...approvalInput(row), policyVersion: "client-policy" })).toThrow(/Policy version/);
    const conditional = candidate({ license_short_name: "CC BY-SA 4.0" });
    expect(() => assertBulkCandidateRightsApproval(approvalInput(conditional))).toThrow(/A判定以外/);
    const wrongOwner = candidate({ source_records: { venue_id: "33333333-3333-4333-8333-333333333333", artist_id: null, work_id: null, exhibition_id: null } });
    expect(() => assertBulkCandidateRightsApproval(approvalInput(wrongOwner))).toThrow(/ownership/);
  });
});
