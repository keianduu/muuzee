import { describe, expect, it, vi } from "vitest";
import { recoverExpiredArtistImport } from "./lib/artist-production-safety";

const expected = {
  manifestId: "00000000-0000-4000-8000-000000000001",
  version: "2026-11-29.4",
  checksum: "a".repeat(64),
  rankMin: 51,
  rankMax: 250,
};

function dbWithRunning(
  metrics: Record<string, unknown>,
  rpcResult: { data: { releasedClaims: number } | null; error: { message: string } | null } = {
    data: { releasedClaims: 3 }, error: null,
  },
) {
  const query = {
    select: () => query,
    eq: () => query,
    limit: async () => ({
      data: [{ id: "run-id", started_at: "2026-11-29T00:00:00Z", metrics }],
      error: null,
    }),
  };
  return {
    from: vi.fn(() => query),
    rpc: vi.fn().mockResolvedValue(rpcResult),
  };
}

describe("Artist Production stale-run recovery boundary", () => {
  it("recovers only an exact Manifest and rank-window run", async () => {
    const db = dbWithRunning({
      manifestId: expected.manifestId,
      manifestVersion: expected.version,
      manifestChecksum: expected.checksum,
      manifestRankMin: expected.rankMin,
      manifestRankMax: expected.rankMax,
    });
    await expect(recoverExpiredArtistImport(db as never, expected)).resolves.toEqual({ recovered: true, releasedClaims: 3 });
    expect(db.rpc).toHaveBeenCalledWith("recover_stale_artist_initial_acquisition_run", { p_run_id: "run-id" });
  });

  it("does not call recovery for another phase or Manifest", async () => {
    const db = dbWithRunning({
      manifestId: expected.manifestId,
      manifestVersion: expected.version,
      manifestChecksum: expected.checksum,
      manifestRankMin: 1,
      manifestRankMax: 50,
    });
    await expect(recoverExpiredArtistImport(db as never, expected)).rejects.toThrow("outside the approved Manifest rank recovery boundary");
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("preserves the database grace and lease rejection", async () => {
    const db = dbWithRunning({
      manifestId: expected.manifestId,
      manifestVersion: expected.version,
      manifestChecksum: expected.checksum,
      manifestRankMin: expected.rankMin,
      manifestRankMax: expected.rankMax,
    }, { data: null, error: { message: "Artist acquisition run still owns an active lease" } });
    await expect(recoverExpiredArtistImport(db as never, expected)).rejects.toThrow("not safely recoverable");
  });
});
