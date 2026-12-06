#!/usr/bin/env -S npx vite-node
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  VENUE_IMAGE_DISCOVERY_BATCH_LIMIT,
  VENUE_IMAGE_DISCOVERY_CANDIDATE_LIMIT,
  VENUE_IMAGE_DISCOVERY_CONCURRENCY,
  canonicalVenueImageScopeContent,
  consumeVenueImageDiscoveryBatch,
  createVenueImageDiscoveryRun,
  recoverExpiredVenueImageDiscoveryRun,
  releaseVenueImageDiscoveryClaims,
  venueImageScopeChecksum,
} from "../src/lib/venue-enrichment/image-acquisition";

const APPROVED_VENUE_IMAGE_PRODUCTION_REF = "lqinmolonctddovltujy";
const APPROVED_VENUE_IMAGE_STG_REF = "steibqgeoqcsfsafaqcv";

function option(name: string, fallback: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function boundedInteger(name: string, fallback: number, min: number, max: number) {
  const value = Number(option(name, String(fallback)));
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  }
  return value;
}

function targetContract(urlValue: string) {
  const url = new URL(urlValue);
  if (process.argv.includes("--prod")) {
    if (url.protocol !== "https:" || url.hostname !== `${APPROVED_VENUE_IMAGE_PRODUCTION_REF}.supabase.co`) {
      throw new Error("Venue image acquisition target is not the approved Production project.");
    }
    return { expectedTarget: APPROVED_VENUE_IMAGE_PRODUCTION_REF, label: "approved-production" };
  }
  if (process.argv.includes("--stg")) {
    if (url.protocol !== "https:" || url.hostname !== `${APPROVED_VENUE_IMAGE_STG_REF}.supabase.co`) {
      throw new Error("Venue image acquisition target is not the approved STG project.");
    }
    return { expectedTarget: APPROVED_VENUE_IMAGE_STG_REF, label: "stg" };
  }
  if (url.protocol !== "http:" || !/^(127\.0\.0\.1|localhost)$/.test(url.hostname)) {
    throw new Error("LOCAL Venue image acquisition requires a LOCAL Supabase URL.");
  }
  return { expectedTarget: "local", label: "local" };
}

async function allRows<T>(
  load: (from: number, to: number) => Promise<{ data: T[] | null; error: { message: string } | null }>,
) {
  const output: T[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await load(from, from + 499);
    if (error) throw new Error(`Venue image Scope read failed: ${error.message}`);
    output.push(...(data || []));
    if (!data || data.length < 500) break;
  }
  return output;
}

async function countState(db: SupabaseClient, scopeId: string, state?: string) {
  let query = db.from("venue_image_discovery_inventory")
    .select("id", { count: "exact", head: true })
    .eq("scope_id", scopeId);
  if (state) query = query.eq("state", state);
  const { count, error } = await query;
  if (error) throw new Error(`Venue image reconciliation failed: ${error.message}`);
  return count || 0;
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
if (!supabaseUrl || !serviceRole) throw new Error("Supabase URL and service role are required.");
const target = targetContract(supabaseUrl);
const db = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
const batch = boundedInteger("--batch", VENUE_IMAGE_DISCOVERY_BATCH_LIMIT, 1, 50);
const concurrency = boundedInteger("--concurrency", VENUE_IMAGE_DISCOVERY_CONCURRENCY, 1, 5);
const maxItems = boundedInteger("--max-items", 599, 1, 10_000);
const maxDurationMinutes = boundedInteger("--max-duration-minutes", 180, 1, 720);

const { data: policy, error: policyError } = await db.from("venue_eligibility_policy_activations")
  .select("policy_version,manifest_checksum,expected_keep")
  .eq("is_active", true)
  .not("activated_at", "is", null)
  .single();
if (policyError || !policy) throw new Error(`Active Venue eligibility policy is unavailable: ${policyError?.message || "missing"}`);

const decisions = await allRows<{ venue_id: string }>(async (from, to) => {
  const result = await db.from("venue_eligibility_decisions")
    .select("venue_id")
    .eq("is_current", true)
    .eq("decision", "keep")
    .not("venue_id", "is", null)
    .order("venue_id", { ascending: true })
    .range(from, to);
  return { data: result.data as Array<{ venue_id: string }> | null, error: result.error };
});
if (decisions.length !== policy.expected_keep || decisions.length > maxItems) {
  throw new Error("Venue image acquisition Keep count is outside the approved execution boundary.");
}
const ids = decisions.map((decision) => decision.venue_id);
const qids = new Map<string, string[]>();
for (let offset = 0; offset < ids.length; offset += 100) {
  const { data, error } = await db.from("venue_external_match_candidates")
    .select("venue_id,external_id")
    .in("venue_id", ids.slice(offset, offset + 100))
    .eq("provider", "wikidata")
    .eq("status", "matched")
    .order("external_id", { ascending: true });
  if (error) throw new Error(`Venue image Scope identity read failed: ${error.message}`);
  for (const row of data || []) qids.set(row.venue_id, [...(qids.get(row.venue_id) || []), row.external_id]);
}
const scopeContent = canonicalVenueImageScopeContent({
  policyVersion: policy.policy_version,
  manifestChecksum: policy.manifest_checksum,
  venues: ids.map((venueId) => ({ venueId, qids: qids.get(venueId) || [] })),
});
const scopeChecksum = venueImageScopeChecksum(scopeContent);
const scopeVersion = option("--scope-version", `${policy.policy_version}.venue-images.v1`);
const { data: prepared, error: prepareError } = await db.rpc("prepare_venue_image_discovery_scope", {
  p_scope_version: scopeVersion,
  p_scope_content: scopeContent,
  p_scope_checksum: scopeChecksum,
  p_expected_count: decisions.length,
  p_candidate_limit: VENUE_IMAGE_DISCOVERY_CANDIDATE_LIMIT,
  p_expected_target: target.expectedTarget,
});
if (prepareError) throw new Error(`Venue image Scope preparation failed: ${prepareError.message}`);
const scope = prepared as { scopeId: string; eligibleCount: number; insertedCount: number; existingCount: number };

const { data: commons, error: commonsError } = await db.from("data_sources").select("id").eq("key", "wikimedia_commons").single();
if (commonsError || !commons) throw new Error(`Wikimedia Commons source is missing: ${commonsError?.message || "missing"}`);
const contract = { scopeId: scope.scopeId, scopeVersion, scopeChecksum };
const staleRecovery = await recoverExpiredVenueImageDiscoveryRun(db, contract);
const runId = await createVenueImageDiscoveryRun(db, { ...contract, dataSourceId: commons.id });
const started = performance.now();
const deadline = started + maxDurationMinutes * 60_000;
const totals = { batches: 0, claimed: 0, completed: 0, noCandidate: 0, officialResearch: 0, retry: 0, permanentFailure: 0, candidatesAdded: 0, providerRequests: 0 };

try {
  while (performance.now() < deadline) {
    const result = await consumeVenueImageDiscoveryBatch(db, { ...contract, runId, limit: batch, concurrency });
    totals.batches += Number(result.claimed > 0);
    for (const key of Object.keys(result) as Array<keyof typeof result>) totals[key] += result[key];
    if (!result.claimed) break;
  }
  if (performance.now() >= deadline) throw new Error("Venue image acquisition exceeded its finite runtime budget.");
  const total = await countState(db, scope.scopeId);
  const completed = await countState(db, scope.scopeId, "completed");
  const noCandidate = await countState(db, scope.scopeId, "no_candidate");
  const officialResearch = await countState(db, scope.scopeId, "official_research");
  const permanentFailure = await countState(db, scope.scopeId, "permanent_failure");
  if (completed + noCandidate + officialResearch + permanentFailure !== total) {
    throw new Error("Venue image acquisition terminal reconciliation failed.");
  }
  const metrics = { ...totals, total, durationMs: Math.round(performance.now() - started), candidatePersistenceOnly: true, primaryMutation: false, storageMutation: false, rightsApproval: false, publicationMutation: false };
  const { error } = await db.from("import_runs").update({
    status: permanentFailure ? "partial" : "completed",
    finished_at: new Date().toISOString(),
    metrics: { ...metrics, scopeId: scope.scopeId, scopeVersion, scopeChecksum },
  }).eq("id", runId).eq("status", "running").select("id").single();
  if (error) throw new Error(`Venue image run completion failed: ${error.message}`);
  console.log(JSON.stringify({ target: target.label, runId, scopeVersion, scopeChecksum, scope, staleRecovery, ...metrics }));
} catch (error) {
  const message = (error instanceof Error ? error.message : "Venue image discovery failed").replace(/[\r\n\t]+/g, " ").slice(0, 500);
  let cleanupFailure: unknown;
  try {
    await releaseVenueImageDiscoveryClaims(db, { runId, error });
    const { error: closeError } = await db.from("import_runs").update({ status: "failed", finished_at: new Date().toISOString(), error_count: 1, errors: [{ message }] })
      .eq("id", runId).eq("status", "running").select("id").single();
    if (closeError) throw new Error(`Venue image run failure closeout failed: ${closeError.message}`);
  } catch (cleanupError) {
    cleanupFailure = cleanupError;
  }
  if (cleanupFailure) throw new AggregateError([error, cleanupFailure], "Venue image discovery failed and cleanup did not complete");
  throw error;
}
