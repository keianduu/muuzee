import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  VENUE_ELIGIBILITY_V10_CHECKSUM,
  VENUE_ELIGIBILITY_V10_COUNTS,
  validateV10ApprovedSummary,
  validateV10ManifestContract,
} from "./apply-venue-eligibility-manifest-v10.mjs";

const summary = JSON.parse(readFileSync(new URL("../data/venue-eligibility/venue-eligibility-summary.v10.json", import.meta.url), "utf8"));
const census = JSON.parse(readFileSync(new URL("../data/venue-eligibility/venue-complete-census.v10.json", import.meta.url), "utf8"));
const spotCheck = JSON.parse(readFileSync(new URL("../data/venue-eligibility/venue-final-spot-check.v10.json", import.meta.url), "utf8"));
const privateManifest = new URL("../artifacts/order3442/venue-eligibility-manifest.v10.json", import.meta.url);

describe("Venue eligibility successor v10", () => {
  it("binds the independently approved policy, checksum, and partition", () => {
    expect(validateV10ApprovedSummary(summary)).toEqual(VENUE_ELIGIBILITY_V10_COUNTS);
    expect(summary.checksum).toBe(VENUE_ELIGIBILITY_V10_CHECKSUM);
    expect(() => validateV10ApprovedSummary({ ...summary, checksum: "0".repeat(64) })).toThrow("approved identity");
    expect(() => validateV10ApprovedSummary({ ...summary, counts: { ...summary.counts, keep: 570 } })).toThrow("approved partition");
  });

  it("keeps the same 20-record spot check and isolates only FAN to Review", () => {
    expect(spotCheck.results).toHaveLength(20);
    expect(spotCheck.corrections).toMatchObject({ approvedMaximum: 10, actual: 1 });
    expect(spotCheck.corrections.keepToReview).toEqual([{ qids: ["Q48750098"], name: "FAN美術館", reasonCode: "current_operation_unconfirmed" }]);
    const fan = census.records.find((record) => record.qids.includes("Q48750098"));
    expect(fan).toMatchObject({ activityResult: "unknown", outcome: "uncertain", evidenceOrigin: "phase_d2_bounded_correction" });
    expect(JSON.stringify({ census, spotCheck })).not.toMatch(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i);
  });

  it.runIf(existsSync(privateManifest))("validates the exact private manifest without trusting the summary", () => {
    const manifest = JSON.parse(readFileSync(privateManifest, "utf8"));
    expect(validateV10ManifestContract(manifest, summary)).toEqual(VENUE_ELIGIBILITY_V10_COUNTS);
    expect(manifest.records.find((record) => record.qids.includes("Q48750098"))).toMatchObject({
      decision: "review",
      reasonCode: "current_operation_unconfirmed",
    });
  });

  it("requires request-host-bound STG/Production targets in the transition migration", () => {
    const migration = readFileSync(new URL("../supabase/migrations/202612030001_venue_eligibility_policy_transition.sql", import.meta.url), "utf8");
    expect(migration).toContain("steibqgeoqcsfsafaqcv");
    expect(migration).toContain("lqinmolonctddovltujy");
    expect(migration).toContain("request.headers");
    expect(migration).toContain("request host does not match target");
    expect(migration).not.toMatch(/truncate|delete\s+from|drop\s+table/i);
  });
});
