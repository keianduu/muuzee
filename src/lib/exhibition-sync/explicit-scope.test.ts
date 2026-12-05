import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeExplicitDailySyncScope, runExhibitionDailySync } from "./daily-sync";

describe("Exhibition Daily Sync explicit execution scope", () => {
  it("deduplicates IDs while preserving their approved order", () => {
    expect(normalizeExplicitDailySyncScope(["exhib-1", "exhib-2", "exhib-1"])).toEqual(["exhib-1", "exhib-2"]);
  });

  it("rejects malformed or over-limit scopes", () => {
    expect(() => normalizeExplicitDailySyncScope("exhib-1")).toThrow("must be an array");
    expect(() => normalizeExplicitDailySyncScope(["exhib-1", " "])).toThrow("invalid external ID");
    expect(() => normalizeExplicitDailySyncScope(Array.from({ length: 31 }, (_, index) => `exhib-${index}`))).toThrow("exceeds 30 records");
  });

  it("keeps ordinary discovery mode available when no explicit scope is supplied", () => {
    expect(normalizeExplicitDailySyncScope(undefined)).toBeUndefined();
  });

  it("rejects unbounded existing-record backfill before touching the database", async () => {
    await expect(runExhibitionDailySync({
      dryRun: false,
      externalIds: ["exhib-1"],
      backfillExisting: true,
    }, {} as SupabaseClient)).rejects.toThrow("cannot be combined with existing-record backfill");
  });

  it("rejects an explicit scope larger than the mutation sample limit before touching the database", async () => {
    const db = { from: () => { throw new Error("database must not be touched"); } };
    await expect(runExhibitionDailySync({
      dryRun: false,
      sampleLimit: 1,
      externalIds: ["exhib-1", "exhib-2"],
    }, db as unknown as SupabaseClient)).rejects.toThrow("Explicit Exhibition scope exceeds sample limit");
  });
});
