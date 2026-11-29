import { describe, expect, it, vi } from "vitest";
import { runArtistInitialAcquisition } from "./artist-initial-acquisition";

describe("Artist initial acquisition run boundary", () => {
  it("persists the maximum Manifest rank in the run contract and final metrics", async () => {
    const inserted: Array<Record<string, unknown>> = [];
    const updated: Array<Record<string, unknown>> = [];
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    const db = {
      from(table: string) {
        if (table === "artist_seed_manifests") {
          const query = {
            select: () => query,
            eq: () => query,
            single: async () => ({
              data: {
                id: "00000000-0000-4000-8000-000000000001",
                data_source_id: "00000000-0000-4000-8000-000000000002",
                version: "2026-11-29.4",
                checksum: "a".repeat(64),
              },
              error: null,
            }),
          };
          return query;
        }
        if (table === "import_runs") {
          return {
            insert(payload: Record<string, unknown>) {
              inserted.push(payload);
              return {
                select: () => ({
                  single: async () => ({ data: { id: "run-id" }, error: null }),
                }),
              };
            },
            update(payload: Record<string, unknown>) {
              updated.push(payload);
              return { eq: async () => ({ error: null }) };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
      rpc,
    };

    const result = await runArtistInitialAcquisition(db as never, {
      manifestId: "00000000-0000-4000-8000-000000000001",
      manifestVersion: "2026-11-29.4",
      manifestChecksum: "a".repeat(64),
      manifestRankMax: 50,
      limit: 50,
    });

    expect(inserted[0]).toMatchObject({
      requested_count: 50,
      metrics: { manifestRankMin: 1, manifestRankMax: 50 },
    });
    expect(rpc).toHaveBeenCalledWith("claim_artist_seed_manifest_inventory", expect.any(Object));
    expect(updated.at(-1)).toMatchObject({
      status: "completed",
      metrics: { manifestRankMin: 1, manifestRankMax: 50, claimed: 0 },
    });
    expect(result).toMatchObject({ manifestRankMin: 1, manifestRankMax: 50, claimed: 0 });
  });

  it("rejects an open-ended or inverted rank window before creating a run", async () => {
    const db = { from: vi.fn() };
    await expect(runArtistInitialAcquisition(db as never, {
      manifestId: "00000000-0000-4000-8000-000000000001",
      manifestVersion: "2026-11-29.4",
      manifestChecksum: "a".repeat(64),
      limit: 50,
    })).rejects.toThrow("rank window");
    await expect(runArtistInitialAcquisition(db as never, {
      manifestId: "00000000-0000-4000-8000-000000000001",
      manifestVersion: "2026-11-29.4",
      manifestChecksum: "a".repeat(64),
      manifestRankMin: 51,
      manifestRankMax: 50,
      limit: 50,
    })).rejects.toThrow("rank window");
    expect(db.from).not.toHaveBeenCalled();
  });
});
