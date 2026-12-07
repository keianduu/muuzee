import { describe, expect, it } from "vitest";
import { safeDailySyncRouteError, safeImageManagementRouteError, safeTargetedResolutionError } from "./safe-operational-error";

describe("safe operational error boundary", () => {
  it("preserves only allowlisted fixed-scope validation messages", () => {
    expect(safeDailySyncRouteError(new Error("Explicit Exhibition scope exceeds 30 records")))
      .toBe("Explicit Exhibition scope exceeds 30 records");
  });

  it("does not expose provider, database, or credential material", () => {
    const secret = "sb_secret_synthetic_exhibition_value";
    expect(safeDailySyncRouteError(new Error(`provider failed Authorization=${secret}`)))
      .toBe("Daily Sync failed safely");
    expect(safeTargetedResolutionError({ message: secret, details: secret, hint: secret }))
      .toBe("Targeted resolution failed safely");
    expect(safeImageManagementRouteError(new Error(`Authorization=${secret}`)))
      .toBe("Image management operation failed safely");
  });

  it("preserves only fixed image-management validation messages", () => {
    expect(safeImageManagementRouteError(new Error("A判定以外のCandidateは一括承認できません。")))
      .toBe("A判定以外のCandidateは一括承認できません。");
  });
});
