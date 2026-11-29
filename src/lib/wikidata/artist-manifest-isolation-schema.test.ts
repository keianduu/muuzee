import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  join(process.cwd(), "supabase/migrations/202611290001_artist_manifest_inventory_isolation.sql"),
  "utf8",
);
const readinessMigration = readFileSync(
  join(process.cwd(), "supabase/migrations/202611290004_artist_production_readiness.sql"),
  "utf8",
);
const staleRecoveryMigration = readFileSync(
  join(process.cwd(), "supabase/migrations/202611290005_artist_acquisition_stale_recovery.sql"),
  "utf8",
);
const recoveryGraceMigration = readFileSync(
  join(process.cwd(), "supabase/migrations/202611290006_artist_acquisition_recovery_grace.sql"),
  "utf8",
);

describe("Artist manifest Inventory isolation schema", () => {
  it("claims through exact manifest membership and identity", () => {
    expect(migration).toContain("create or replace function public.claim_artist_seed_manifest_inventory(");
    expect(migration).toContain("candidate.version = p_manifest_version");
    expect(migration).toContain("candidate.checksum = p_manifest_checksum");
    expect(migration).toContain("join public.artist_seed_manifest_items manifest_item");
    expect(migration).toContain("manifest_item.manifest_id = p_manifest_id");
    expect(migration).toContain("run.metrics ->> 'manifestRankMax'");
    expect(migration).toContain("manifest_item.rank <= manifest_max_rank");
    expect(migration).toContain("for update of inventory skip locked");
  });

  it("requires the run contract and rejects settlement outside the exact manifest", () => {
    expect(migration).toContain("run.metrics ->> 'manifestId' = p_manifest_id::text");
    expect(migration).toContain("run.metrics ->> 'manifestVersion' = p_manifest_version");
    expect(migration).toContain("run.metrics ->> 'manifestChecksum' = p_manifest_checksum");
    expect(migration).toContain("raise exception 'Artist settlement item is outside the exact manifest run boundary'");
    expect(migration).toContain("return public.settle_wikidata_artist_inventory_batch");
  });

  it("tightens Production acquisition to a closed rank window and bounded settlement", () => {
    expect(readinessMigration).toContain("run.metrics ->> 'manifestRankMin'");
    expect(readinessMigration).toContain("run.metrics ->> 'manifestRankMax'");
    expect(readinessMigration).toContain("manifest_item.rank between manifest_min_rank and manifest_max_rank");
    expect(readinessMigration).toContain("limit least(greatest(coalesce(p_limit, 50), 1), 50)");
    expect(readinessMigration).toContain("Artist manifest settlement must contain 1 to 5 items");
    expect(readinessMigration).toContain("import_runs_single_running_artist_initial_acquisition_uq");
  });

  it("stages bounded manifest chunks and finalizes membership atomically", () => {
    expect(readinessMigration).toContain("create table public.artist_seed_manifest_staging_items");
    expect(readinessMigration).toContain("Artist seed manifest staging batch must contain 1 to 50 items");
    expect(readinessMigration).toContain("create or replace function public.finalize_artist_seed_manifest(");
    expect(readinessMigration).toContain("pg_advisory_xact_lock");
    expect(readinessMigration).toContain("Artist seed manifest staging membership is incomplete");
    expect(readinessMigration).toContain("delete from public.artist_seed_manifest_staging_items");
  });

  it("recovers only expired acquisition leases before resume", () => {
    expect(staleRecoveryMigration).toContain("recover_stale_artist_initial_acquisition_run");
    expect(staleRecoveryMigration).toContain("lease_expires_at > effective_now");
    expect(staleRecoveryMigration).toContain("Artist acquisition run still owns an active lease");
    expect(staleRecoveryMigration).toContain("release_artist_discovery_inventory_claims");
    expect(staleRecoveryMigration).toContain("staleRunRecovered");
    expect(recoveryGraceMigration).toContain("started_at + interval '5 minutes'");
    expect(recoveryGraceMigration).toContain("inside the active recovery grace period");
    expect(recoveryGraceMigration).toContain("lease_expires_at > effective_now");
  });
});
