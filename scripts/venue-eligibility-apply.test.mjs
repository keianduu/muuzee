import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import {
  expectedRelationSnapshot,
  validateManifestContract,
} from "./apply-venue-eligibility-manifest.mjs";
import {
  canonicalVenueEligibilityManifestContent,
  venueEligibilityManifestChecksum,
} from "./lib/venue-eligibility-manifest.mjs";

const script = readFileSync(new URL("./apply-venue-eligibility-manifest.mjs", import.meta.url), "utf8");

test("Venue eligibility apply is exact-target, explicit, and reversible", () => {
  assert.match(script, /Exact --prod target confirmation is required/);
  assert.match(script, /if \(!options\.apply\)/);
  assert.match(script, /hostname !== `\$\{TARGET\}\.supabase\.co`/);
  assert.match(script, /apply_venue_eligibility_manifest_v2/);
  assert.match(script, /preflight_venue_eligibility_manifest_v2/);
  assert.match(script, /p_manifest_content: manifestContent/);
  assert.match(script, /deactivate_venue_eligibility_policy/);
  assert.match(script, /relationStateComplete !== true/);
  assert.match(script, /expectedRelationSnapshot\(manifest\)/);
  assert.doesNotMatch(script, /rpc\("venue_eligibility_foreign_key_snapshot"\)/);
  assert.doesNotMatch(script, /truncate|delete\s+from|reset/i);
});

test("rebuilds the expected FK snapshot from audited manifest evidence", () => {
  const foreignKeys = Array.from({ length: 23 }, (_, index) => ({
    schema_name: "public",
    table_name: `relation_${index}`,
    column_name: "venue_id",
  }));
  const all = Object.fromEntries(foreignKeys.map((foreignKey, index) => [
    `${foreignKey.table_name}.${foreignKey.column_name}`,
    index === 0 ? 2 : 0,
  ]));
  assert.deepEqual(expectedRelationSnapshot({
    foreignKeys,
    records: [
      { venueId: "venue-a", relationCounts: { all } },
    ],
  })["relation_0.venue_id"], { "venue-a": 2 });
  const incomplete = structuredClone(all);
  delete incomplete["relation_22.venue_id"];
  assert.throws(() => expectedRelationSnapshot({
    foreignKeys,
    records: [{ venueId: "venue-a", relationCounts: { all: incomplete } }],
  }), /Missing relation count/);
});

function record(venueId, decision) {
  return {
    venueId,
    qids: [`Q${venueId}`],
    name: `Venue ${venueId}`,
    nameEn: null,
    venueType: "museum",
    publicationStatus: "draft",
    officialUrl: null,
    directTypeIds: ["Q33506"],
    discoveryRootIds: ["Q33506"],
    decision,
    previousDecision: null,
    transition: "new",
    confidence: "low",
    reasonCode: "broad_museum_review",
    matchedClassIds: [],
    evidenceUrls: [],
    evidenceSources: ["wikidata_saved_payload"],
    identityConflicts: { multipleQids: false, conflictingEvidence: false },
    relationStateComplete: true,
    relationCounts: { all: {}, serviceProtection: {}, auditHistory: {} },
  };
}

test("canonical manifest checksum is record-order stable and content-sensitive", () => {
  const records = [record("2", "review"), record("1", "keep")];
  const checksum = venueEligibilityManifestChecksum("test-policy", records);
  assert.equal(checksum, venueEligibilityManifestChecksum("test-policy", [...records].reverse()));
  assert.match(canonicalVenueEligibilityManifestContent("test-policy", records), /^\{"policyVersion":"test-policy","records":\[/);
  for (const mutate of [
    (items) => { items[0].decision = "exclude"; },
    (items) => { items[0].venueId = "replacement"; },
    (items) => { items[0].evidenceUrls = ["https://example.com/evidence"]; },
    (items) => { items[0].relationCounts.all["collection_holdings.venue_id"] = 1; },
    (items) => { items.pop(); },
  ]) {
    const changed = structuredClone(records);
    mutate(changed);
    assert.notEqual(venueEligibilityManifestChecksum("test-policy", changed), checksum);
  }
});

test("manifest validation rejects tampering, duplicate IDs, and wrong target", () => {
  const records = [record("1", "keep"), record("2", "review"), record("3", "exclude")];
  const policy = "test-policy";
  const checksum = venueEligibilityManifestChecksum(policy, records);
  const contract = { target: "prod-ref", policy, checksum, expected: { total: 3, keep: 1, review: 1, exclude: 1 } };
  const manifest = { target: contract.target, policyVersion: policy, checksum, records };
  assert.deepEqual(validateManifestContract(manifest, contract), { keep: 1, review: 1, exclude: 1 });
  const changed = structuredClone(manifest);
  changed.records[0].evidenceUrls = ["https://example.com/tampered"];
  assert.throws(() => validateManifestContract(changed, contract), /content checksum mismatch/);
  const duplicate = structuredClone(manifest);
  duplicate.records[2].venueId = duplicate.records[1].venueId;
  duplicate.checksum = venueEligibilityManifestChecksum(policy, duplicate.records);
  assert.throws(() => validateManifestContract(duplicate, { ...contract, checksum: duplicate.checksum }), /duplicate Canonical IDs/);
  assert.throws(() => validateManifestContract({ ...manifest, target: "stg-ref" }, contract), /identity mismatch/);
});
