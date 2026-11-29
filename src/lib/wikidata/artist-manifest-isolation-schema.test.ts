import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  join(process.cwd(), "supabase/migrations/202611290001_artist_manifest_inventory_isolation.sql"),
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
});
