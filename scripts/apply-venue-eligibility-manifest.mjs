import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import {
  canonicalVenueEligibilityManifestContent,
  venueEligibilityManifestChecksum,
} from "./lib/venue-eligibility-manifest.mjs";

const TARGET = "lqinmolonctddovltujy";
const POLICY = "2026-12-01.2";
const CHECKSUM = "8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416";
const EXPECTED = { total: 4946, keep: 1462, review: 2814, exclude: 670 };

function flags(argv) {
  return { apply: argv.includes("--apply"), deactivate: argv.includes("--deactivate"), prod: argv.includes("--prod") };
}

export function validateManifestContract(manifest, contract) {
  if (manifest.policyVersion !== contract.policy || manifest.checksum !== contract.checksum || manifest.target !== contract.target) throw new Error("Venue eligibility manifest identity mismatch");
  if (!Array.isArray(manifest.records) || manifest.records.length !== contract.expected.total) throw new Error("Venue eligibility manifest count mismatch");
  const calculatedChecksum = venueEligibilityManifestChecksum(manifest.policyVersion, manifest.records);
  if (calculatedChecksum !== manifest.checksum || calculatedChecksum !== contract.checksum) throw new Error("Venue eligibility manifest content checksum mismatch");
  const counts = Object.fromEntries(["keep", "review", "exclude"].map((decision) => [decision, manifest.records.filter((record) => record.decision === decision).length]));
  if (counts.keep !== contract.expected.keep || counts.review !== contract.expected.review || counts.exclude !== contract.expected.exclude) throw new Error("Venue eligibility manifest partition mismatch");
  if (new Set(manifest.records.map((record) => record.venueId)).size !== contract.expected.total) throw new Error("Venue eligibility manifest contains duplicate Canonical IDs");
  if (manifest.records.some((record) => record.relationStateComplete !== true)) throw new Error("Venue eligibility relation evidence is incomplete");
  return counts;
}

export function validateManifest(manifest) {
  return validateManifestContract(manifest, { target: TARGET, policy: POLICY, checksum: CHECKSUM, expected: EXPECTED });
}

export function expectedRelationSnapshot(manifest) {
  if (!Array.isArray(manifest.foreignKeys) || manifest.foreignKeys.length !== 23) throw new Error("Venue eligibility foreign-key evidence must contain all 23 definitions");
  const keys = manifest.foreignKeys.map((foreignKey) => {
    if (foreignKey.schema_name !== "public" || !foreignKey.table_name || !foreignKey.column_name) throw new Error("Invalid Venue eligibility foreign-key definition");
    return `${foreignKey.table_name}.${foreignKey.column_name}`;
  });
  if (new Set(keys).size !== keys.length) throw new Error("Duplicate Venue eligibility foreign-key definition");
  const snapshot = Object.fromEntries(keys.map((key) => [key, {}]));
  for (const record of manifest.records) {
    for (const key of keys) {
      const raw = record.relationCounts?.all?.[key];
      if (raw === undefined || raw === null || raw === "") throw new Error(`Missing relation count for ${key}`);
      const count = Number(raw);
      if (!Number.isSafeInteger(count) || count < 0) throw new Error(`Invalid relation count for ${key}`);
      if (count > 0) snapshot[key][record.venueId] = count;
    }
  }
  return snapshot;
}

export async function runVenueEligibilityApply(argv = process.argv.slice(2), env = process.env) {
  const options = flags(argv);
  if (!options.prod) throw new Error("Exact --prod target confirmation is required");
  const artifact = resolve("artifacts/order3442/venue-eligibility-manifest.v2.json");
  const manifest = JSON.parse(readFileSync(artifact, "utf8"));
  const counts = validateManifest(manifest);
  const manifestContent = canonicalVenueEligibilityManifestContent(manifest.policyVersion, manifest.records);

  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || new URL(url).hostname !== `${TARGET}.supabase.co`) throw new Error("Exact Production Supabase environment is required");
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const relationSnapshot = expectedRelationSnapshot(manifest);
  if (!options.apply) {
    const { data, error } = await db.rpc("preflight_venue_eligibility_manifest_v2", {
      p_policy_version: POLICY,
      p_manifest_checksum: CHECKSUM,
      p_manifest_content: manifestContent,
      p_records: manifest.records,
      p_relation_snapshot: relationSnapshot,
      p_expected_target: TARGET,
    });
    if (error) throw error;
    return { mode: "dry-run", target: TARGET, policyVersion: POLICY, checksum: CHECKSUM, counts, preflight: data };
  }

  if (options.deactivate) {
    const { data, error } = await db.rpc("deactivate_venue_eligibility_policy", { p_policy_version: POLICY, p_manifest_checksum: CHECKSUM });
    if (error) throw error;
    return { mode: "deactivate", target: TARGET, deactivated: data === true };
  }
  const { data, error } = await db.rpc("apply_venue_eligibility_manifest_v2", {
    p_policy_version: POLICY,
    p_manifest_checksum: CHECKSUM,
    p_manifest_content: manifestContent,
    p_records: manifest.records,
    p_relation_snapshot: relationSnapshot,
    p_expected_target: TARGET,
  });
  if (error) throw error;
  return { mode: "apply", target: TARGET, result: data };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runVenueEligibilityApply().then((result) => process.stdout.write(`${JSON.stringify(result)}\n`)).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Venue eligibility apply failed"}\n`);
    process.exitCode = 1;
  });
}
