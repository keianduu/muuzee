import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  canonicalVenueImageScopeContent,
  discoverVenueImageCandidates,
  isTransientVenueImageProviderError,
  mapVenueImageDiscoveryFailClosed,
  venueImageScopeChecksum,
} from "./image-acquisition";

const migration = readFileSync(
  join(process.cwd(), "supabase/migrations/202612060001_venue_image_discovery_inventory.sql"),
  "utf8",
);
const runner = readFileSync(join(process.cwd(), "scripts/run-venue-image-acquisition.ts"), "utf8");

describe("Venue image acquisition contract", () => {
  it("creates a deterministic immutable Keep Scope checksum", () => {
    const first = canonicalVenueImageScopeContent({
      policyVersion: "2026-12-03.10",
      manifestChecksum: "a".repeat(64),
      venues: [
        { venueId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", qids: ["Q2", "Q1", "Q2"] },
        { venueId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", qids: [] },
      ],
    });
    const second = canonicalVenueImageScopeContent({
      policyVersion: "2026-12-03.10",
      manifestChecksum: "a".repeat(64),
      venues: [
        { venueId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", qids: [] },
        { venueId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", qids: ["Q1", "Q2"] },
      ],
    });
    expect(first).toBe(second);
    expect(venueImageScopeChecksum(first)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("routes a Keep Venue without a Wikidata identity to official research without provider calls", async () => {
    await expect(discoverVenueImageCandidates({
      venue: { id: "venue", name: "公式情報のみの施設", name_en: null },
      qids: [],
    })).resolves.toEqual({
      outcome: "official_research",
      candidates: [],
      trace: [{ source: "official_research", result: "wikidata_identity_missing" }],
      providerRequests: 0,
      providerResponseBytes: 0,
    });
  });

  it("binds persistence to active Keep membership and candidate-only side effects", () => {
    expect(migration).toContain("decision.is_current and decision.decision = 'keep'");
    expect(migration).toContain("Scope differs from active Keep membership");
    expect(migration).toContain("eligibility changed after Scope creation");
    expect(migration).toContain("for update skip locked");
    expect(migration).toContain("target.attempt_count >= p_max_attempts");
    expect(migration).toContain("recover_stale_venue_image_discovery_run");
    expect(migration).toContain("active recovery grace period");
    expect(migration).toContain("still owns an active lease");
    expect(migration).toContain("official_research");
    expect(migration).toContain("candidate_count between 0 and 3");
    expect(migration).toContain("existing Candidate for the same Venue/Commons file");
    expect(migration).toContain("'unreviewed', 'needs_review'");
    expect(migration).toContain("v_primary_after <> v_primary_before");
    expect(migration).toContain("v_approved_after <> v_approved_before");
    expect(migration).not.toMatch(/insert into public\.media_assets/i);
    expect(migration).not.toMatch(/update public\.media_assets/i);
    expect(migration).not.toMatch(/(?:insert|update)[\s\S]{0,120}rights_status\s*=\s*'approved'/i);
    expect(migration).not.toMatch(/update public\.venue_eligibility_decisions/i);
  });

  it("retries transient provider failures but fails closed on integrity failures", () => {
    expect(isTransientVenueImageProviderError(new Error("HTTP 429 Too Many Requests"))).toBe(true);
    expect(isTransientVenueImageProviderError(new Error("HTTP 503 Service Unavailable"))).toBe(true);
    expect(isTransientVenueImageProviderError(new Error("request timeout"))).toBe(true);
    expect(isTransientVenueImageProviderError(new Error("Scope ownership mismatch"))).toBe(false);
  });

  it("hard-binds remote execution and the candidate-only run contract", () => {
    expect(runner).toContain('APPROVED_VENUE_IMAGE_PRODUCTION_REF = "lqinmolonctddovltujy"');
    expect(runner).toContain('APPROVED_VENUE_IMAGE_STG_REF = "steibqgeoqcsfsafaqcv"');
    expect(runner).toContain("canonicalVenueImageScopeContent");
    expect(runner).toContain("venueImageScopeChecksum");
    expect(runner).toContain("recoverExpiredVenueImageDiscoveryRun");
    expect(runner).toContain("candidatePersistenceOnly: true");
    expect(runner).toContain("primaryMutation: false");
    expect(runner).toContain("storageMutation: false");
    expect(runner).toContain("rightsApproval: false");
    expect(runner).toContain("publicationMutation: false");
  });

  it("stops assigning new work after a persistence failure and waits for in-flight work", async () => {
    const started: number[] = [];
    const completed: number[] = [];
    let release: (() => void) | undefined;
    const slow = new Promise<void>((resolve) => { release = resolve; });
    const run = mapVenueImageDiscoveryFailClosed([0, 1, 2], 2, async (item) => {
      started.push(item);
      if (item === 0) throw new Error("candidate ownership mismatch");
      await slow;
      completed.push(item);
      return item;
    });
    await Promise.resolve();
    expect(started).toEqual([0, 1]);
    release?.();
    await expect(run).rejects.toThrow("candidate ownership mismatch");
    expect(completed).toEqual([1]);
    expect(started).toEqual([0, 1]);
  });
});
