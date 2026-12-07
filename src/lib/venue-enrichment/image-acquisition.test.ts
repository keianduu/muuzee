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
import { validateVenueImageIdentity } from "./image-identity";
import { scoreVenueImageTitle } from "./image-discovery";
import { safeVenueImageOperationalError } from "@/lib/security/safe-operational-error";

const migration = readFileSync(
  join(process.cwd(), "supabase/migrations/202612060001_venue_image_discovery_inventory.sql"),
  "utf8",
);
const runner = readFileSync(join(process.cwd(), "scripts/run-venue-image-acquisition.ts"), "utf8");

describe("Venue image acquisition contract", () => {
  it("does not retain gala or portrait files as Venue facility Candidates", () => {
    expect(scoreVenueImageTitle(
      "File:Aby Rosen and Samantha Boardman Whitney Museum gala.jpg",
      ["Whitney Museum of American Art"],
      "commons_category",
    )).toBeNull();
    expect(scoreVenueImageTitle(
      "File:Whitney Museum of American Art exterior.jpg",
      ["Whitney Museum of American Art"],
      "commons_category",
    )).not.toBeNull();
  });

  it("rejects a Human QID before image discovery even when stored labels claim a Venue", () => {
    const result = validateVenueImageIdentity({
      name: "Whitney Museum of American Art",
      officialUrl: "https://whitney.org/",
    }, {
      id: "Q1065207",
      labelJa: null,
      labelEn: "Tom Richards",
      aliases: [],
      description: "American artist",
      officialUrl: null,
      latitude: null,
      longitude: null,
      imageFileTitle: "Thomas Richards.jpg",
      commonsCategory: null,
      wikipediaArticleTitle: "Tom Richards",
      countryId: "Q30",
      raw: { claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q5" } } } }] } },
    });
    expect(result).toEqual({ valid: false, reason: "human_identity", signals: [] });
  });

  it("accepts a facility identity using independent name and official-domain evidence", () => {
    const result = validateVenueImageIdentity({
      name: "ホイットニー美術館",
      nameEn: "Whitney Museum of American Art",
      officialUrl: "https://whitney.org/visit",
    }, {
      id: "Q639791",
      labelJa: "ホイットニー美術館",
      labelEn: "Whitney Museum of American Art",
      aliases: ["The Whitney Museum"],
      description: "art museum in New York City",
      officialUrl: "https://whitney.org/",
      latitude: 40.739588,
      longitude: -74.008863,
      imageFileTitle: "Whitney Museum of American Art (49051573133).jpg",
      commonsCategory: "Whitney Museum of American Art",
      wikipediaArticleTitle: "Whitney Museum of American Art",
      countryId: "Q30",
      raw: { claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q207694" } } } }] } },
    });
    expect(result.valid).toBe(true);
    expect(result.signals).toEqual(expect.arrayContaining(["name_or_alias", "official_domain"]));
  });

  it("routes an identity with no Canonical alignment to review instead of using its image", () => {
    const result = validateVenueImageIdentity({ name: "Example Museum", officialUrl: "https://example-museum.test/" }, {
      id: "Q999",
      labelJa: null,
      labelEn: "Unrelated Institution",
      aliases: [],
      description: null,
      officialUrl: "https://unrelated.test/",
      latitude: null,
      longitude: null,
      imageFileTitle: "Unrelated.jpg",
      commonsCategory: null,
      wikipediaArticleTitle: null,
      countryId: null,
      raw: { claims: {} },
    });
    expect(result).toMatchObject({ valid: false, reason: "official_domain_conflict" });
  });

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
      providerRequestCountKind: "estimated",
      providerResponseBytes: null,
      providerFailureCount: 0,
    });
  });

  it("does not settle an all-provider failure as a normal empty result", async () => {
    await expect(discoverVenueImageCandidates({
      venue: { id: "venue", name: "Provider failure venue", name_en: null },
      qids: ["Q1"],
    }, {
      discoverFiles: async () => ({
        qid: "Q1",
        files: [],
        trace: [{ source: "wikidata", status: "retryable_provider_failure" }],
        failures: [{ source: "wikidata", kind: "retryable_provider_failure" }],
      }),
    })).rejects.toMatchObject({ kind: "retryable_provider_failure" });
  });

  it("records partial provider failure without discarding a successful Candidate", async () => {
    const result = await discoverVenueImageCandidates({
      venue: { id: "venue", name: "Partial Venue", name_en: null },
      qids: ["Q1"],
    }, {
      discoverFiles: async () => ({
        qid: "Q1",
        files: [{ fileTitle: "File:Partial Venue.jpg", discoverySource: "wikidata_p18", score: 30 }],
        trace: [
          { source: "wikidata_p18", status: "success", found: true },
          { source: "commons_category", status: "retryable_provider_failure" },
        ],
        failures: [{ source: "commons_category", kind: "retryable_provider_failure" }],
      }),
      getMetadata: async () => ({
        fileTitle: "File:Partial Venue.jpg",
        imageUrl: "https://upload.wikimedia.org/partial.jpg",
        thumbnailUrl: null,
        sourceUrl: "https://commons.wikimedia.org/wiki/File:Partial_Venue.jpg",
        author: "Author",
        credit: "Credit",
        licenseShortName: "CC BY 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
        usageTerms: "Attribution",
        raw: { query: { pages: {} } },
      }),
    });
    expect(result.outcome).toBe("completed");
    expect(result.candidates).toHaveLength(1);
    expect(result.providerFailureCount).toBe(1);
    expect(result.providerRequestCountKind).toBe("estimated");
    expect(result.providerResponseBytes).toBeNull();
  });

  it("suppresses synthetic secrets from provider and cleanup errors", () => {
    const secret = "sb_secret_synthetic_venue_image_must_not_escape";
    const safe = safeVenueImageOperationalError(Object.assign(new Error(`failed with ${secret}`), {
      request: { headers: { authorization: `Bearer ${secret}` } },
      response: { body: secret },
    }));
    expect(safe).not.toContain(secret);
    expect(safe).toContain("Provider output was suppressed");
  });

  it("binds persistence to active Keep membership and candidate-only side effects", () => {
    expect(migration).toContain("decision.is_current and decision.decision = 'keep'");
    expect(migration).toContain("Scope differs from active Keep membership");
    expect(migration).toContain("eligibility changed after Scope creation");
    expect(migration).toContain("for update skip locked");
    expect(migration).toContain("target.attempt_count >= p_max_attempts");
    expect(migration).toContain("target.attempt_count < 3");
    expect(migration).toContain("p_ordinal_limit");
    expect(migration).toContain("recover_stale_venue_image_discovery_run");
    expect(migration).toContain("active recovery grace period");
    expect(migration).toContain("still owns an active lease");
    expect(migration).toContain("official_research");
    expect(migration).toContain("candidate_count between 0 and 3");
    expect(migration).toContain("existing Candidate for the same Venue/Commons file");
    expect(migration).toContain("Human relevance/Rights decision");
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
    expect(runner).toContain('APPROVED_VENUE_IMAGE_SCOPE_CHECKSUM = "6f8450aa3325be404e1dcab1d410079fea0a020640e06f61ee998b324070ed87"');
    expect(runner).toContain('APPROVED_VENUE_IMAGE_SCOPE_VERSION = "2026-12-03.10.venue-images.v2"');
    expect(runner).toContain("--execution-limit");
    expect(runner).toContain("ordinalLimit: executionLimit");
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
