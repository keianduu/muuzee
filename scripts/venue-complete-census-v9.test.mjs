import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { protectedRelationSnapshot } from "./apply-venue-eligibility-manifest-v9.mjs";
import { buildVenueEligibilityV9, venueCensusId } from "./build-venue-complete-census-v9.mjs";

const V8_CHECKSUM = "0e9533a2b1fe00a0802cfa0e29e51f23377dd35078ea9749e2c44c144ba4cca6";
const knownDefects = ["Q11337011", "Q24868410", "Q11273192", "Q1053582", "Q5878014", "Q5421529", "Q141554920", "Q20043654", "Q11386430"];
const relationImpact = { hasServiceProtection: false, hasAuditHistory: false, serviceProtectionTotal: 0, auditHistoryTotal: 0 };

function record(index, decision, qid = `Q${index + 1}`) {
  return {
    venueId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    qids: [qid],
    name: `Venue ${index}`,
    nameEn: null,
    venueType: "museum",
    publicationStatus: "draft",
    officialUrl: null,
    countryCode: "JP",
    directTypeIds: ["Q207694"],
    discoveryRootIds: ["Q33506"],
    previousDecision: decision,
    decision,
    transition: `${decision}->${decision}`,
    transitionReason: "v8",
    facilityCategory: "art_museum",
    identityEvidence: "wikidata_saved_payload",
    relevanceEvidence: "wikidata_saved_payload",
    activityEvidence: "wikidata_saved_payload",
    confidence: "high",
    reasonCode: "core_art_class",
    matchedClassIds: ["Q207694"],
    evidenceUrls: [],
    geographicScope: "japan",
    relationStateComplete: true,
    relationCounts: { all: {}, serviceProtection: {}, auditHistory: {} },
    relationImpact,
  };
}

function fixture() {
  const records = Array.from({ length: 4_946 }, (_, index) => {
    const decision = index < 611 ? "keep" : index < 611 + 3_736 ? "review" : "exclude";
    return record(index, decision, index < knownDefects.length ? knownDefects[index] : `Q${index + 1}`);
  });
  const evidence = records.slice(0, 611).map((venue, index) => {
    const falseRecord = index < 4;
    const uncertainRecord = index >= 4 && index < 9;
    return {
      censusId: venueCensusId(venue.qids, venue.name),
      qids: venue.qids,
      name: venue.name,
      identityResult: "confirmed",
      relevanceResult: falseRecord ? "ineligible" : "eligible",
      activityResult: falseRecord ? "closed" : uncertainRecord ? "unknown" : "active",
      evidenceUrls: [`https://official.example.test/venue/${index}`],
      rationale: `施設 ${index} のIdentity、art relevance、current operationを公式情報で個別確認した。`,
      outcome: falseRecord ? "verified_false" : uncertainRecord ? "uncertain" : "verified_correct",
      evidenceCheckedDate: "2026-12-03",
    };
  });
  return {
    v8Manifest: {
      target: "lqinmolonctddovltujy",
      policyVersion: "2026-12-03.8-proposal",
      checksum: V8_CHECKSUM,
      foreignKeys: [
        { table_name: "collection_holdings", column_name: "venue_id" },
        { table_name: "venue_eligibility_decisions", column_name: "venue_id" },
      ],
      records,
    },
    v8Summary: { policyVersion: "2026-12-03.8-proposal", checksum: V8_CHECKSUM, counts: { keep: 611, review: 3_736, exclude: 599 } },
    independentEvidence: { records: evidence.slice(0, 150) },
    developmentCensus: { records: evidence.slice(150, 208).map((row) => ({ qid: row.qids[0] })) },
    batchEvidence: [{ records: evidence.slice(150) }],
    benchmark: { version: "test", japan: [] },
    generatedAt: "2026-12-03T00:00:00.000Z",
  };
}

describe("Venue complete census v9", () => {
  it("builds an immutable successor from an exact 611-record census and isolates every defect to Review", () => {
    const result = buildVenueEligibilityV9(fixture());

    expect(result.census.evidenceCoverage).toEqual({ completed: 611, missing: 0, rate: 1 });
    expect(result.census.evidenceOrigins).toEqual({ v8IndependentReuse: 150, v8DevelopmentRevalidated: 58, phaseC5NewResearch: 403 });
    expect(result.census.outcomeCounts).toEqual({ verified_correct: 602, verified_false: 4, identity_mismatch: 0, uncertain: 5 });
    expect(result.summary.counts).toEqual({ keep: 602, review: 3_745, exclude: 599 });
    expect(result.summary.changedFromV8).toBe(9);
    expect(result.audit.finalKeepEvidenceCoverage).toEqual({ numerator: 602, denominator: 602, rate: 1 });
    expect(result.manifest.records.filter((row) => knownDefects.includes(row.qids[0])).every((row) => row.decision === "review")).toBe(true);
    expect(result.manifest.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(result.census)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}/i);
  });

  it("fails closed when evidence is missing or generic", () => {
    const missing = fixture();
    missing.batchEvidence[0].records.pop();
    expect(() => buildVenueEligibilityV9(missing)).toThrow("exactly 611");

    const generic = fixture();
    generic.batchEvidence[0].records[0].rationale = "official URL";
    expect(() => buildVenueEligibilityV9(generic)).toThrow("facility-specific");
  });

  it("rejects positive labels without confirmed identity, relevance, and activity", () => {
    const input = fixture();
    input.batchEvidence[0].records[0] = {
      ...input.batchEvidence[0].records[0],
      outcome: "verified_correct",
      activityResult: "unknown",
    };
    expect(() => buildVenueEligibilityV9(input)).toThrow("incomplete evidence");
  });

  it("keeps the generic transition and exact v2 rollback boundary without destructive SQL", () => {
    const script = readFileSync(new URL("./apply-venue-eligibility-manifest-v9.mjs", import.meta.url), "utf8");
    const migration = readFileSync(new URL("../supabase/migrations/202612030001_venue_eligibility_policy_transition.sql", import.meta.url), "utf8");
    expect(script).toContain("rollback_venue_eligibility_policy_transition");
    expect(script).not.toContain("deactivate_venue_eligibility_policy");
    expect(migration).toContain("decision_origin <> 'human_override'");
    expect(migration).not.toMatch(/truncate|delete\s+from|drop\s+table/i);
  });

  it("keeps the eligibility ledger FK out of the protected relation snapshot", () => {
    const foreignKeys = [
      ...Array.from({ length: 23 }, (_, index) => ({ table_name: `relation_${index}`, column_name: "venue_id" })),
      { table_name: "venue_eligibility_decisions", column_name: "venue_id" },
    ];
    const all = Object.fromEntries(foreignKeys.map((row) => [`${row.table_name}.${row.column_name}`, 0]));
    all["relation_0.venue_id"] = 1;
    const snapshot = protectedRelationSnapshot({ foreignKeys, records: [{ venueId: "venue-a", relationCounts: { all } }] });
    expect(Object.keys(snapshot)).toHaveLength(23);
    expect(snapshot["relation_0.venue_id"]).toEqual({ "venue-a": 1 });
    expect(snapshot).not.toHaveProperty("venue_eligibility_decisions.venue_id");
  });
});
