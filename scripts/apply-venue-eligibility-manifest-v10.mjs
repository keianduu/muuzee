import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { canonicalVenueEligibilityV3Content, venueEligibilityV3Checksum } from "./lib/venue-eligibility-manifest-v3.mjs";

export const VENUE_ELIGIBILITY_V10_TARGET = "lqinmolonctddovltujy";
export const VENUE_ELIGIBILITY_V10_POLICY = "2026-12-03.10";
export const VENUE_ELIGIBILITY_V10_CHECKSUM = "a2ccf2b315504a0ca392ea142eebb2124f8ced100aa835eae49ab3b6bd31083a";
export const VENUE_ELIGIBILITY_V10_COUNTS = Object.freeze({ total: 4_946, keep: 569, review: 3_778, exclude: 599 });
const PREVIOUS_POLICY = "2026-12-01.2";
const PREVIOUS_CHECKSUM = "8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416";

function flags(argv) {
  return { prod: argv.includes("--prod"), apply: argv.includes("--apply"), rollback: argv.includes("--rollback-to-v2") };
}

export function validateV10ApprovedSummary(summary) {
  if (summary.policyVersion !== VENUE_ELIGIBILITY_V10_POLICY || summary.checksum !== VENUE_ELIGIBILITY_V10_CHECKSUM) {
    throw new Error("Venue v10 approved identity mismatch");
  }
  if (summary.total !== VENUE_ELIGIBILITY_V10_COUNTS.total
    || ["keep", "review", "exclude"].some((decision) => summary.counts?.[decision] !== VENUE_ELIGIBILITY_V10_COUNTS[decision])) {
    throw new Error("Venue v10 approved partition mismatch");
  }
  return VENUE_ELIGIBILITY_V10_COUNTS;
}

export function validateV10ManifestContract(manifest, summary) {
  validateV10ApprovedSummary(summary);
  if (manifest.target !== VENUE_ELIGIBILITY_V10_TARGET
    || manifest.policyVersion !== VENUE_ELIGIBILITY_V10_POLICY
    || manifest.checksum !== VENUE_ELIGIBILITY_V10_CHECKSUM
    || manifest.checksum !== summary.checksum) throw new Error("Venue v10 manifest identity mismatch");
  if (manifest.records.length !== VENUE_ELIGIBILITY_V10_COUNTS.total
    || new Set(manifest.records.map((record) => record.venueId)).size !== VENUE_ELIGIBILITY_V10_COUNTS.total) {
    throw new Error("Venue v10 manifest identity partition mismatch");
  }
  if (venueEligibilityV3Checksum(VENUE_ELIGIBILITY_V10_POLICY, manifest.records) !== VENUE_ELIGIBILITY_V10_CHECKSUM) {
    throw new Error("Venue v10 manifest checksum mismatch");
  }
  const actual = Object.fromEntries(["keep", "review", "exclude"].map((decision) => [
    decision,
    manifest.records.filter((record) => record.decision === decision).length,
  ]));
  if (["keep", "review", "exclude"].some((decision) => actual[decision] !== VENUE_ELIGIBILITY_V10_COUNTS[decision])) {
    throw new Error("Venue v10 manifest decision partition mismatch");
  }
  if (manifest.records.some((record) => record.relationStateComplete !== true)) throw new Error("Venue v10 relation evidence is incomplete");
  return { ...VENUE_ELIGIBILITY_V10_COUNTS };
}

export function protectedRelationSnapshot(manifest) {
  if (!Array.isArray(manifest.foreignKeys) || manifest.foreignKeys.length < 24) throw new Error("Venue v10 FK inventory is incomplete");
  const ledger = manifest.foreignKeys.filter((row) => row.table_name === "venue_eligibility_decisions" && row.column_name === "venue_id");
  if (ledger.length !== 1) throw new Error("Venue eligibility Ledger FK must be identified exactly once");
  const protectedKeys = manifest.foreignKeys
    .filter((row) => row.table_name !== "venue_eligibility_decisions")
    .map((row) => `${row.table_name}.${row.column_name}`);
  if (new Set(protectedKeys).size !== protectedKeys.length) throw new Error("Duplicate protected Venue FK definition");
  const snapshot = Object.fromEntries(protectedKeys.map((key) => [key, {}]));
  for (const record of manifest.records) for (const key of protectedKeys) {
    const value = Number(record.relationCounts?.all?.[key]);
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid relation count for ${key}`);
    if (value > 0) snapshot[key][record.venueId] = value;
  }
  return snapshot;
}

export async function runVenueEligibilityV10(argv = process.argv.slice(2), env = process.env) {
  const options = flags(argv);
  if (!options.prod) throw new Error("Exact --prod target confirmation is required");
  if (options.rollback && !options.apply) throw new Error("Rollback requires explicit --apply confirmation");
  const manifest = JSON.parse(readFileSync("artifacts/order3442/venue-eligibility-manifest.v10.json", "utf8"));
  const summary = JSON.parse(readFileSync("data/venue-eligibility/venue-eligibility-summary.v10.json", "utf8"));
  const counts = validateV10ManifestContract(manifest, summary);
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || new URL(url).hostname !== `${VENUE_ELIGIBILITY_V10_TARGET}.supabase.co`) {
    throw new Error("Exact Production Supabase environment is required");
  }
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  if (options.rollback) {
    const { data, error } = await db.rpc("rollback_venue_eligibility_policy_transition", {
      p_policy_version: PREVIOUS_POLICY,
      p_manifest_checksum: PREVIOUS_CHECKSUM,
      p_expected_target: VENUE_ELIGIBILITY_V10_TARGET,
    });
    if (error) throw error;
    return { mode: "rollback-to-v2", target: VENUE_ELIGIBILITY_V10_TARGET, result: data };
  }
  const parameters = {
    p_policy_version: VENUE_ELIGIBILITY_V10_POLICY,
    p_manifest_checksum: VENUE_ELIGIBILITY_V10_CHECKSUM,
    p_manifest_content: canonicalVenueEligibilityV3Content(VENUE_ELIGIBILITY_V10_POLICY, manifest.records),
    p_records: manifest.records,
    p_expected_counts: counts,
    p_relation_snapshot: protectedRelationSnapshot(manifest),
    p_expected_target: VENUE_ELIGIBILITY_V10_TARGET,
    p_previous_policy_version: PREVIOUS_POLICY,
    p_previous_manifest_checksum: PREVIOUS_CHECKSUM,
  };
  const rpc = options.apply ? "apply_venue_eligibility_manifest_transition" : "preflight_venue_eligibility_manifest_transition";
  const { data, error } = await db.rpc(rpc, parameters);
  if (error) throw error;
  return {
    mode: options.apply ? "apply" : "dry-run",
    target: VENUE_ELIGIBILITY_V10_TARGET,
    policyVersion: VENUE_ELIGIBILITY_V10_POLICY,
    checksum: VENUE_ELIGIBILITY_V10_CHECKSUM,
    counts,
    result: data,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) runVenueEligibilityV10().then((result) => {
  process.stdout.write(`${JSON.stringify(result)}\n`);
}).catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : "Venue v10 transition failed"}\n`);
  process.exitCode = 1;
});
