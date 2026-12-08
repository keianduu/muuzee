import { describe, expect, it } from "vitest";
import { countImageCandidatesByOwner, countRowsByOwner, imageCandidateCount, imageEditorQuery, requestedImageEditor } from "./admin-list-relations";

describe("Admin list relation candidate state", () => {
  it("matches the image registration screen by excluding inactive and review-rejected rows", () => {
    expect(imageCandidateCount([{
      source_image_candidates: [
        { is_active: true, review_status: "unreviewed", rights_status: "needs_review" },
        { is_active: false, review_status: "unreviewed", rights_status: "needs_review" },
        { is_active: true, review_status: "rejected", rights_status: "needs_review" },
        { is_active: true, review_status: "unreviewed", rights_status: "rejected" },
      ],
    }])).toBe(2);
  });

  it("keeps Work and image candidate counts independent per master", () => {
    const workCounts = countRowsByOwner([
      { matched_venue_id: "venue-1" },
      { matched_venue_id: "venue-1" },
      { matched_venue_id: "venue-2" },
    ], "matched_venue_id");
    const imageCounts = countImageCandidatesByOwner([
      { venue_id: "venue-1", source_image_candidates: [{ is_active: true }, { is_active: false }] },
      { venue_id: "venue-2", source_image_candidates: [{ is_active: true }, { is_active: true }] },
    ], "venue_id");

    expect(workCounts.get("venue-1")).toBe(2);
    expect(imageCounts.get("venue-1")).toBe(1);
    expect(workCounts.get("venue-2")).toBe(1);
    expect(imageCounts.get("venue-2")).toBe(2);
  });

  it.each([
    ["venues", "venueEdit"],
    ["artists", "artistEdit"],
    ["exhibitions", "exhibitionEdit"],
  ] as const)("deep-links %s directly to its image editor without losing list filters", (entity, editKey) => {
    const query = imageEditorQuery(
      "status=unpublished&q=tokyo&selected=old&panel=image&candidate=candidate-1&venueEdit=basic&artistEdit=basic&exhibitionEdit=basic",
      entity,
      "target-1",
    );
    const params = new URLSearchParams(query);
    expect(params.get("status")).toBe("unpublished");
    expect(params.get("q")).toBe("tokyo");
    expect(params.get("selected")).toBe("target-1");
    expect(params.get("panel")).toBeNull();
    expect(params.get("candidate")).toBeNull();
    expect(params.get(editKey)).toBe("image");
    expect(requestedImageEditor(params, entity)).toBe(true);
    for (const otherKey of ["venueEdit", "artistEdit", "exhibitionEdit"].filter((key) => key !== editKey)) {
      expect(params.get(otherKey)).toBeNull();
    }
  });
});
