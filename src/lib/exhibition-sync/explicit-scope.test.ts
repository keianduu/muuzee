import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeExplicitDailySyncScope, refreshDailySyncPriorityTiers, runExhibitionDailySync, safeRecordApplyFailure, type DailySyncResult } from "./daily-sync";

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

describe("safeRecordApplyFailure", () => {
  it("keeps only allowlisted stage and DB code without provider messages", () => {
    const result = safeRecordApplyFailure("relations", { code: "23514", message: "synthetic-secret-value" });
    expect(result).toEqual({ message: "Record apply failed safely", stage: "relations", code: "23514" });
    expect(JSON.stringify(result)).not.toContain("synthetic-secret-value");
  });

  it("drops nonstandard provider codes", () => {
    expect(safeRecordApplyFailure("provenance", { code: "token=synthetic-secret-value" })).toEqual({ message: "Record apply failed safely", stage: "provenance" });
  });
});

describe("refreshDailySyncPriorityTiers", () => {
  function result() {
    return { errors: [] } as unknown as DailySyncResult;
  }

  it("does not run the legacy all-Venue refresh while eligibility isolation is active", async () => {
    const calls: string[] = [];
    const db = { rpc: async (name: string) => {
      calls.push(name);
      if (name === "venue_eligibility_isolation_active") return { data: true, error: null };
      return { data: null, error: null };
    } } as unknown as SupabaseClient;
    const syncResult = result();

    await refreshDailySyncPriorityTiers(db, "2026-12-06", syncResult);

    expect(calls).toEqual(["venue_eligibility_isolation_active", "refresh_artist_priority_tiers"]);
    expect(syncResult.errors).toEqual([]);
  });

  it("preserves the legacy Venue refresh when eligibility isolation is inactive", async () => {
    const calls: string[] = [];
    const db = { rpc: async (name: string) => {
      calls.push(name);
      if (name === "venue_eligibility_isolation_active") return { data: false, error: null };
      return { data: null, error: null };
    } } as unknown as SupabaseClient;

    await refreshDailySyncPriorityTiers(db, "2026-12-06", result());

    expect(calls).toEqual(["venue_eligibility_isolation_active", "refresh_venue_priority_tiers", "refresh_artist_priority_tiers"]);
  });
});
