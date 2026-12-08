import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SourceImageCandidateRow } from "@/lib/admin/types";
import { MasterImageCandidateCard } from "./master-image-candidate";

vi.stubGlobal("React", React);

function candidate(rightsStatus: "approved" | "needs_review" | "rejected"): SourceImageCandidateRow {
  return {
    id: `candidate-${rightsStatus}`,
    image_url: "https://example.com/candidate.jpg",
    thumbnail_url: null,
    provider: "wikimedia_commons",
    stable_identifier: "candidate",
    source_url: "https://commons.wikimedia.org/wiki/File:Candidate.jpg",
    author: "Author",
    credit: "Credit",
    license_short_name: "CC BY 4.0",
    license_url: "https://creativecommons.org/licenses/by/4.0/",
    usage_terms: "Attribution",
    rights_status: rightsStatus,
    candidate_entity_id: "Q1",
    candidate_entity_label: "Candidate",
    candidate_match_confidence: 1,
    candidate_match_threshold: 1,
    candidate_kind: "image",
    discovery_source: "wikidata_p18",
    contents_rights_type: null,
    contents_access: null,
    review_status: rightsStatus === "rejected" ? "rejected" : "unreviewed",
    is_active: true,
  };
}

describe("MasterImageCandidateCard", () => {
  it("uses one registration action and keeps explicit Human Rights confirmation", () => {
    const markup = renderToStaticMarkup(<MasterImageCandidateCard candidate={candidate("needs_review")} subjectLabel="Venue" busy={false} onRegister={vi.fn()}/>);
    expect(markup).toContain("Evidenceと利用条件を確認");
    expect(markup).toContain("画像を登録");
    expect(markup).toContain("disabled");
    expect(markup).not.toContain("Rightsを確認</button>");
  });

  it("does not ask for Rights confirmation again when already approved", () => {
    const markup = renderToStaticMarkup(<MasterImageCandidateCard candidate={candidate("approved")} subjectLabel="Venue" busy={false} onRegister={vi.fn()}/>);
    expect(markup).toContain("画像を登録");
    expect(markup).not.toContain("admin-rights-confirmation");
    expect(markup).not.toContain("disabled");
  });

  it("keeps unusable Candidates unavailable", () => {
    const markup = renderToStaticMarkup(<MasterImageCandidateCard candidate={candidate("rejected")} subjectLabel="Venue" busy={false} onRegister={vi.fn()}/>);
    expect(markup).toContain("disabled");
    expect(markup).toContain("登録できません");
  });
});
