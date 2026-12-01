import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { expectedRelationSnapshot } from "./apply-venue-eligibility-manifest.mjs";

const script = readFileSync(new URL("./apply-venue-eligibility-manifest.mjs", import.meta.url), "utf8");

test("Venue eligibility apply is exact-target, explicit, and reversible", () => {
  assert.match(script, /Exact --prod target confirmation is required/);
  assert.match(script, /if \(!options\.apply\)/);
  assert.match(script, /hostname !== `\$\{TARGET\}\.supabase\.co`/);
  assert.match(script, /apply_venue_eligibility_manifest_v2/);
  assert.match(script, /deactivate_venue_eligibility_policy/);
  assert.match(script, /relationStateComplete !== true/);
  assert.match(script, /expectedRelationSnapshot\(manifest\)/);
  assert.doesNotMatch(script, /rpc\("venue_eligibility_foreign_key_snapshot"\)/);
  assert.doesNotMatch(script, /truncate|delete\s+from|reset/i);
});

test("rebuilds the expected FK snapshot from audited manifest evidence", () => {
  assert.deepEqual(expectedRelationSnapshot({
    foreignKeys: [{ table_name: "collection_holdings", column_name: "venue_id" }],
    records: [
      { venueId: "venue-a", relationCounts: { all: { "collection_holdings.venue_id": 2 } } },
      { venueId: "venue-b", relationCounts: { all: { "collection_holdings.venue_id": 0 } } },
    ],
  }), { "collection_holdings.venue_id": { "venue-a": 2 } });
});
