import { describe, expect, it } from "vitest";
import { masterHasImageIssue } from "./master-repository";

describe("master image issue fallback semantics", () => {
  it("matches the server contract for missing and review queues", () => {
    expect(masterHasImageIssue("no_image", [], [])).toBe(true);
    expect(masterHasImageIssue("no_image", [], [{ is_active: true, review_status: "unreviewed", rights_status: "needs_review" }])).toBe(false);
    expect(masterHasImageIssue("rights_needs_review", [], [{ is_active: true, review_status: "unreviewed", rights_status: "needs_review" }])).toBe(true);
    expect(masterHasImageIssue("rights_needs_review", [], [{ is_active: false, review_status: "unreviewed", rights_status: "needs_review" }])).toBe(false);
  });

  it("preserves Primary, expiry, candidate-count, and identity diagnostics", () => {
    expect(masterHasImageIssue("primary_missing", [], [])).toBe(true);
    expect(masterHasImageIssue("primary_missing", [{ is_primary: true, rights_status: "approved" }], [])).toBe(false);
    expect(masterHasImageIssue("rights_expired_changed", [{ is_primary: true, rights_status: "approved", valid_until: "2026-12-06" }], [], new Set(), "2026-12-07")).toBe(true);
    expect(masterHasImageIssue("multiple_candidates", [], [
      { is_active: true, review_status: "unreviewed", rights_status: "needs_review" },
      { is_active: true, review_status: "accepted", rights_status: "approved" },
    ])).toBe(true);
    expect(masterHasImageIssue("identity_mismatch", [], [{ id: "candidate-1", notes: null }], new Set(["candidate-1"]))).toBe(true);
    expect(masterHasImageIssue("identity_mismatch", [], [{ notes: "identity_mismatch: wrong subject" }])).toBe(true);
  });
});
