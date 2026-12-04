import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync("supabase/migrations/202612040001_exhibition_resolution_leases.sql", "utf8");
const worker = readFileSync("src/lib/master-resolution/worker.ts", "utf8");
const dailySyncRoute = readFileSync("src/app/api/admin/imports/daily-sync/route.ts", "utf8");

describe("exhibition-driven Master resolution safety contract", () => {
  it("claims the existing mention ledgers with bounded leases and SKIP LOCKED", () => {
    expect(migration).toContain("claim_exhibition_resolution_mentions");
    expect(migration).toContain("for update skip locked");
    expect(migration).toContain("resolution_claim_expires_at");
    expect(migration).toContain("least(coalesce(p_limit, 10), 50)");
  });

  it("requires the lease owner for all settlement paths", () => {
    expect(migration).toContain("resolution_claimed_by is distinct from p_worker_id");
    expect(migration).toContain("Existing canonical Venue relation conflict");
    expect(migration).toContain("Existing canonical Artist relation conflict");
    expect(migration).toContain("to service_role");
    expect(migration).toContain("from public, anon, authenticated");
  });

  it("keeps Review or Exclude Venues out of automatic Exhibition relations", () => {
    expect(worker).toContain("getVenueEligibilityGate");
    expect(worker).toContain('eligibility.decision !== "keep"');
    expect(worker).toContain('outcome: "eligibility_review"');
  });

  it("separates image discovery and scopes resolution to the current import mentions", () => {
    expect(worker).toContain("skipImageDiscovery: true");
    expect(dailySyncRoute).toContain("resolutionMentionIds");
    expect(dailySyncRoute).toContain("mentionIds");
    expect(dailySyncRoute).toContain("runTargetedMasterResolution");
  });
});
