import { describe, expect, it } from "vitest";
import { safeDailySyncRouteError, safeTargetedResolutionError } from "./safe-operational-error";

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
  });
});
