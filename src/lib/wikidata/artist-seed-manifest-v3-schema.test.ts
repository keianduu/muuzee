import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(join(process.cwd(), "supabase/migrations/202611290002_artist_seed_manifest_v3.sql"), "utf8");

describe("Artist seed Manifest v3 schema", () => {
  it("supports 5,000 items while keeping exact manifest membership", () => {
    expect(migration).toContain("item_count between 1 and 5000");
    expect(migration).toContain("rank between 1 and 5000");
    expect(migration).toContain("jsonb_array_length(p_items) > 5000");
  });

  it("keeps same-version checksums immutable and validates category evidence", () => {
    expect(migration).toContain("version already exists with a different checksum");
    expect(migration).toContain("primarySelectionCategory");
    expect(migration).toContain("collectionEvidence");
    expect(migration).not.toContain("checksum = excluded.checksum");
  });
});
