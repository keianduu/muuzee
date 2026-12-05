import { describe, expect, it } from "vitest";
import { normalizeAdminExplicitExhibitionScope } from "./admin-explicit-scope";

describe("normalizeAdminExplicitExhibitionScope", () => {
  it("preserves an exact bounded Exhibition canary scope", () => {
    expect(normalizeAdminExplicitExhibitionScope("exhib-82368, exhib-81368,exhib-81905"))
      .toEqual(["exhib-82368", "exhib-81368", "exhib-81905"]);
  });

  it.each([
    "exhib-1,exhib-1",
    "exhib-1,not-an-exhibition",
    "exhib-1,exhib-2,exhib-3,exhib-4,exhib-5,exhib-6",
  ])("fails closed for an unsafe scope: %s", (value) => {
    expect(normalizeAdminExplicitExhibitionScope(value)).toEqual([]);
  });

  it("does not accept array-valued query parameters", () => {
    expect(normalizeAdminExplicitExhibitionScope(["exhib-1", "exhib-2"])).toEqual([]);
  });
});
