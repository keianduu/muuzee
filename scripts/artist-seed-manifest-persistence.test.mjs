import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  APPROVED_ARTIST_PROD_PROJECT_REF,
  APPROVED_ARTIST_STG_PROJECT_REF,
  ARTIST_MANIFEST_STAGE_BATCH_SIZE,
  persistArtistManifest,
  validateArtistManifest,
  validateArtistManifestTarget,
} from "./lib/artist-seed-manifest-persistence.mjs";

describe("Artist seed manifest persistence", () => {
  it("verifies committed v1/v2/v3 history and the current v4 manifest checksum", () => {
    for (const version of ["v1", "v2", "v3", "v4"]) {
      const manifest = JSON.parse(readFileSync(`data/artist-acquisition/mvp-artist-seed-manifest.${version}.json`, "utf8"));
      expect(validateArtistManifest(manifest).artists.length).toBeGreaterThanOrEqual(1000);
    }
    expect(ARTIST_MANIFEST_STAGE_BATCH_SIZE).toBe(50);
  });
  it("fails closed for an unapproved remote target", () => {
    expect(() => validateArtistManifestTarget({ target: "local", supabaseUrl: `https://${APPROVED_ARTIST_STG_PROJECT_REF}.supabase.co` })).toThrow("explicit approved target");
    expect(() => validateArtistManifestTarget({ target: "stg", projectRef: APPROVED_ARTIST_STG_PROJECT_REF, supabaseUrl: `https://${APPROVED_ARTIST_PROD_PROJECT_REF}.supabase.co` })).toThrow("approved Artist STG target");
    expect(() => validateArtistManifestTarget({ target: "prod", projectRef: APPROVED_ARTIST_PROD_PROJECT_REF, supabaseUrl: `https://${APPROVED_ARTIST_STG_PROJECT_REF}.supabase.co` })).toThrow("approved Artist Production target");
    expect(validateArtistManifestTarget({ target: "stg", projectRef: APPROVED_ARTIST_STG_PROJECT_REF, supabaseUrl: `https://${APPROVED_ARTIST_STG_PROJECT_REF}.supabase.co` }).hostname).toBe(`${APPROVED_ARTIST_STG_PROJECT_REF}.supabase.co`);
    expect(validateArtistManifestTarget({ target: "prod", projectRef: APPROVED_ARTIST_PROD_PROJECT_REF, supabaseUrl: `https://${APPROVED_ARTIST_PROD_PROJECT_REF}.supabase.co` }).hostname).toBe(`${APPROVED_ARTIST_PROD_PROJECT_REF}.supabase.co`);
  });

  it("resumes one exact generation and stages bounded chunks before finalization", async () => {
    const run = {
      id: "00000000-0000-4000-8000-000000000010",
      data_source_id: "00000000-0000-4000-8000-000000000020",
      status: "running",
      operation_type: "artist_seed_manifest_generation",
      requested_count: 51,
      metrics: { scope: "scope", version: "version", checksum: "a".repeat(64) },
    };
    const chain = (data) => {
      const query = {
        select: () => query, eq: () => query, contains: () => query,
        order: () => query, limit: () => query, single: () => Promise.resolve({ data, error: null }),
        then: (resolve) => resolve({ data, error: null }),
      };
      return query;
    };
    const db = {
      from(table) {
        if (table === "data_sources") return chain({ id: run.data_source_id });
        if (table === "import_runs") return chain([run]);
        throw new Error(`Unexpected table ${table}`);
      },
      rpc: vi.fn(async (name) => name === "finalize_artist_seed_manifest"
        ? { data: { itemCount: 51 }, error: null }
        : { data: { stagedCount: 51 }, error: null }),
    };
    const manifest = {
      scope: "scope", version: "version", checksum: "a".repeat(64),
      artists: Array.from({ length: 51 }, (_, index) => ({ rank: index + 1, qid: `Q${index + 1}` })),
    };

    const result = await persistArtistManifest(db, manifest);

    expect(result).toMatchObject({ runId: run.id, itemCount: 51 });
    expect(db.rpc.mock.calls.map(([name]) => name)).toEqual([
      "stage_artist_seed_manifest_items",
      "stage_artist_seed_manifest_items",
      "finalize_artist_seed_manifest",
    ]);
    expect(db.rpc.mock.calls[0][1].p_items).toHaveLength(50);
    expect(db.rpc.mock.calls[1][1].p_items).toHaveLength(1);
  });
});
