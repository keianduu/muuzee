import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../../supabase/migrations/202611300002_work_identity_safety.sql", import.meta.url),
  "utf8",
);

describe("Work identity safety migration", () => {
  it("serializes cross-source adoption at the supporting identity boundary", () => {
    expect(migration).toContain("pg_advisory_xact_lock(hashtextextended(v_identity_lock_key, 0))");
    expect(migration).toContain("c.artist_id::text");
    expect(migration).toContain("c.matched_venue_id::text");
    expect(migration).toContain("array[c.title, c.title_ja, c.title_en, c.title_original]");
  });

  it("keeps unknown-year candidates inside the same lock boundary", () => {
    const lockSection = migration.slice(
      migration.indexOf("for v_identity_lock_key in"),
      migration.indexOf("if v_work_id is null then"),
    );
    expect(lockSection).not.toContain("year_text");
    expect(lockSection).not.toContain("created_year_from");
  });
});
