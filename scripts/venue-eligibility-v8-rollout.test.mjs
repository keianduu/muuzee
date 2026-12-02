import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { protectedRelationSnapshot, validateV8ManifestContract } from "./apply-venue-eligibility-manifest-v8.mjs";
import { venueEligibilityV3Checksum } from "./lib/venue-eligibility-manifest-v3.mjs";

describe("Venue eligibility v8 rollout preparation", () => {
  it("distinguishes the Ledger FK from dynamically protected relations", () => {
    const foreignKeys = [
      ...Array.from({ length: 23 }, (_, index) => ({ table_name: `relation_${index}`, column_name: "venue_id" })),
      { table_name: "venue_eligibility_decisions", column_name: "venue_id" },
    ];
    const all = Object.fromEntries(foreignKeys.map((row) => [`${row.table_name}.${row.column_name}`, 0]));
    all["relation_0.venue_id"] = 2;
    const snapshot = protectedRelationSnapshot({ foreignKeys, records: [{ venueId: "a", relationCounts: { all } }] });
    expect(Object.keys(snapshot)).toHaveLength(23);
    expect(snapshot["relation_0.venue_id"]).toEqual({ a: 2 });
    expect(snapshot).not.toHaveProperty("venue_eligibility_decisions.venue_id");
  });

  it("keeps rollback distinct from global deactivation", () => {
    const script = readFileSync(new URL("./apply-venue-eligibility-manifest-v8.mjs", import.meta.url), "utf8");
    const migration = readFileSync(new URL("../supabase/migrations/202612030001_venue_eligibility_policy_transition.sql", import.meta.url), "utf8");
    expect(script).toContain("rollback_venue_eligibility_policy_transition");
    expect(script).not.toContain("deactivate_venue_eligibility_policy");
    expect(migration).toContain("decision_origin <> 'human_override'");
    expect(migration).toContain("public.venue_eligibility_foreign_key_snapshot()");
    expect(migration).not.toMatch(/truncate|delete\s+from|drop\s+table/i);
  });

  it("rejects manifest content that differs from its exact summary contract", () => {
    const records = Array.from({ length: 4_946 }, (_, index) => ({ venueId: String(index), decision: index === 0 ? "review" : "keep", relationStateComplete: true }));
    const policyVersion = "2026-12-03.8-proposal";
    expect(() => validateV8ManifestContract({ target: "lqinmolonctddovltujy", policyVersion, checksum: venueEligibilityV3Checksum(policyVersion, records), records }, { policyVersion, checksum: venueEligibilityV3Checksum(policyVersion, records), counts: { keep: 4_945, review: 1, exclude: 0 } })).toThrow(/record schema mismatch/);
  });
});
