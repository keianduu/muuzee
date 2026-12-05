import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync("supabase/migrations/202612040001_exhibition_resolution_leases.sql", "utf8");
const worker = readFileSync("src/lib/master-resolution/worker.ts", "utf8");
const dailySyncRoute = readFileSync("src/app/api/admin/imports/daily-sync/route.ts", "utf8");
const targetedResolutionRoute = readFileSync("src/app/api/admin/imports/targeted-resolution/route.ts", "utf8");
const safeOperationalError = readFileSync("src/lib/security/safe-operational-error.ts", "utf8");
const dailySync = readFileSync("src/lib/exhibition-sync/daily-sync.ts", "utf8");
const dailySyncForm = readFileSync("src/components/admin/daily-sync-form.tsx", "utf8");
const e2eRunner = readFileSync("scripts/run-exhibition-resolution-local-e2e.ts", "utf8");

describe("exhibition-driven Master resolution safety contract", () => {
  it("claims the existing mention ledgers with bounded leases and SKIP LOCKED", () => {
    expect(migration).toContain("claim_exhibition_resolution_mentions");
    expect(migration).toContain("for update skip locked");
    expect(migration).toContain("resolution_claim_expires_at");
    expect(migration).toContain("resolution_claimed_at");
    expect(migration).toContain("least(coalesce(p_limit, 10), 50)");
    expect(migration).toContain("resolution_attempts < 3");
  });

  it("requires the lease owner for all settlement paths", () => {
    expect(migration).toContain("resolution_claimed_by is distinct from p_worker_id");
    expect(migration).toContain("Existing canonical Venue relation conflict");
    expect(migration).toContain("Existing canonical Artist relation conflict");
    expect(migration).toContain("to service_role");
    expect(migration).toContain("from public, anon, authenticated");
    expect(migration).toContain("Venue is not Keep under the active eligibility policy");
    expect(migration).toContain("source identity ownership conflict");
    expect(migration).toContain("release_exhibition_resolution_claims");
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
    expect(dailySyncRoute).toContain("externalIds: body.externalIds");
    expect(dailySyncRoute).not.toContain("runTargetedMasterResolution");
    expect(dailySyncRoute).toContain("resolutionHandoff");
    expect(dailySyncRoute).toContain("safeDailySyncRouteError");
    expect(targetedResolutionRoute).toContain("safeTargetedResolutionError");
    expect(safeOperationalError).not.toContain(".details");
    expect(dailySyncForm).toContain("targetedResolutionPending");
    expect(dailySyncForm).toContain("未処理");
    expect(dailySyncForm).toContain('/api/admin/imports/targeted-resolution');
    expect(dailySyncForm).toContain("sampleLimit: 5");
    expect(dailySyncForm).toContain("externalIds: approvedExternalIds");
    expect(dailySyncForm).toContain('result.externalIds.join(", ")');
    expect(dailySync).toContain("durationMs: number");
    expect(dailySyncForm).toContain("backfillExisting: false");
    expect(dailySyncForm).toContain("!approvedExternalIds.length");
    expect(worker).toContain("normalizeResolutionScope");
    expect(worker).not.toContain("slice(0, MAX_RESOLUTION_BATCH_SIZE)");
  });

  it("hard-binds the remote E2E canary to the approved STG project", () => {
    expect(e2eRunner).toContain('process.argv.includes("--stg")');
    expect(e2eRunner).toContain('process.env.MUUZEE_STG_PROJECT_REF !== "steibqgeoqcsfsafaqcv"');
    expect(e2eRunner).toContain('fixture.startsWith("order34426-")');
    expect(e2eRunner).toContain('like("slug", "order34426-%")');
    expect(e2eRunner).toContain('url !== "https://steibqgeoqcsfsafaqcv.supabase.co"');
    expect(e2eRunner).not.toContain("lqinmolonctddovltujy");
  });
});
