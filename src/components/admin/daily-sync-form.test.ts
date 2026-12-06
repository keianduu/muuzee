import { describe, expect, it } from "vitest";
import { normalizeSafeDailySyncErrors } from "./daily-sync-form";

describe("normalizeSafeDailySyncErrors", () => {
  it("keeps only allowlisted operational classification fields", () => {
    const result = normalizeSafeDailySyncErrors([
      { externalId: "exhib-1", stage: "relations", code: "23514", message: "synthetic-secret-value" },
      { stage: "venue_priority_refresh", code: "token=synthetic-secret-value" },
    ]);
    expect(result).toEqual([
      { externalId: "exhib-1", stage: "relations", code: "23514" },
      { externalId: null, stage: "venue_priority_refresh", code: null },
    ]);
    expect(JSON.stringify(result)).not.toContain("synthetic-secret-value");
  });

  it("drops unclassified provider payloads", () => {
    expect(normalizeSafeDailySyncErrors([{ message: "synthetic-secret-value" }, null])).toEqual([]);
  });
});
