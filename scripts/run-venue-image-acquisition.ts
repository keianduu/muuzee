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
import { safeVenueImageOperationalError } from "../src/lib/security/safe-operational-error";

const APPROVED_VENUE_IMAGE_PRODUCTION_REF = "lqinmolonctddovltujy";
const APPROVED_VENUE_IMAGE_STG_REF = "steibqgeoqcsfsafaqcv";
const APPROVED_VENUE_IMAGE_POLICY = "2026-12-03.10";
const APPROVED_VENUE_IMAGE_ELIGIBILITY_CHECKSUM = "a2ccf2b315504a0ca392ea142eebb2124f8ced100aa835eae49ab3b6bd31083a";
const APPROVED_VENUE_IMAGE_SCOPE_CHECKSUM = "6f8450aa3325be404e1dcab1d410079fea0a020640e06f61ee998b324070ed87";
const APPROVED_VENUE_IMAGE_SCOPE_COUNT = 599;
const APPROVED_VENUE_IMAGE_SCOPE_VERSION = "2026-12-03.10.venue-images.v2";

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
    return { expectedTarget: APPROVED_VENUE_IMAGE_PRODUCTION_REF, label: "approved-production", production: true };
  }
  if (process.argv.includes("--stg")) {
    if (url.protocol !== "https:" || url.hostname !== `${APPROVED_VENUE_IMAGE_STG_REF}.supabase.co`) {
      throw new Error("Venue image acquisition target is not the approved STG project.");
    }
    return { expectedTarget: APPROVED_VENUE_IMAGE_STG_REF, label: "stg", production: false };
  }
  if (url.protocol !== "http:" || !/^(127\.0\.0\.1|localhost)$/.test(url.hostname)) {
    throw new Error("LOCAL Venue image acquisition requires a LOCAL Supabase URL.");
  }
  return { expectedTarget: "local", label: "local", production: false };
}

async function allRows<T>(
  load: (from: number, to: number) => Promise<{ data: T[] | null; error: { message: string } | null }>,
) {
  const output: T[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await load(from, from + 499);
    if (error) throw new Error(safeVenueImageOperationalError(error, "Venue image Scope read"));
    output.push(...(data || []));
    if (!data || data.length < 500) break;
  }
  return output;
}

async function countState(db: SupabaseClient, scopeId: string, state?: string, ordinalLimit?: number) {
  let query = db.from("venue_image_discovery_inventory")
    .select("id", { count: "exact", head: true })
    .eq("scope_id", scopeId);
  if (state) query = query.eq("state", state);
  if (ordinalLimit) query = query.lte("ordinal", ordinalLimit);
  const { count, error } = await query;
  if (error) throw new Error(safeVenueImageOperationalError(error, "Venue image reconciliation"));
  return count || 0;
}

async function nextRetryDelay(db: SupabaseClient, scopeId: string, ordinalLimit: number) {
  const { data, error } = await db.from("venue_image_discovery_inventory")
    .select("next_attempt_at")
    .eq("scope_id", scopeId)
    .eq("state", "retry")
    .lte("ordinal", ordinalLimit)
    .not("next_attempt_at", "is", null)
    .order("next_attempt_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(safeVenueImageOperationalError(error, "Venue image retry checkpoint"));
  if (!data?.next_attempt_at) return null;
  return Math.max(0, new Date(data.next_attempt_at).getTime() - Date.now());
}

function wait(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
if (!supabaseUrl || !serviceRole) throw new Error("Supabase URL and service role are required.");
const target = targetContract(supabaseUrl);
const db = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
const batch = boundedInteger("--batch", VENUE_IMAGE_DISCOVERY_BATCH_LIMIT, 1, 50);
const concurrency = boundedInteger("--concurrency", VENUE_IMAGE_DISCOVERY_CONCURRENCY, 1, 5);
const maxDurationMinutes = boundedInteger("--max-duration-minutes", 180, 1, 720);

const { data: policy, error: policyError } = await db.from("venue_eligibility_policy_activations")
  .select("policy_version,manifest_checksum,expected_keep")
  .eq("is_active", true)
  .not("activated_at", "is", null)
  .single();
if (policyError || !policy) throw new Error(safeVenueImageOperationalError(policyError, "Active Venue eligibility policy read"));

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
if (!decisions.length) throw new Error("Venue image acquisition effective Keep Scope is empty.");
const ids = decisions.map((decision) => decision.venue_id);
const qids = new Map<string, string[]>();
for (let offset = 0; offset < ids.length; offset += 100) {
  const { data, error } = await db.from("venue_external_match_candidates")
    .select("venue_id,external_id")
    .in("venue_id", ids.slice(offset, offset + 100))
    .eq("provider", "wikidata")
    .eq("status", "matched")
    .order("external_id", { ascending: true });
  if (error) throw new Error(safeVenueImageOperationalError(error, "Venue image Scope identity read"));
  for (const row of data || []) qids.set(row.venue_id, [...(qids.get(row.venue_id) || []), row.external_id]);
}
const scopeContent = canonicalVenueImageScopeContent({
  policyVersion: policy.policy_version,
  manifestChecksum: policy.manifest_checksum,
  venues: ids.map((venueId) => ({ venueId, qids: qids.get(venueId) || [] })),
});
const scopeChecksum = venueImageScopeChecksum(scopeContent);
const scopeVersion = option("--scope-version", `${policy.policy_version}.venue-images.v2`);
if (target.production && (
  policy.policy_version !== APPROVED_VENUE_IMAGE_POLICY
  || policy.manifest_checksum !== APPROVED_VENUE_IMAGE_ELIGIBILITY_CHECKSUM
  || decisions.length !== APPROVED_VENUE_IMAGE_SCOPE_COUNT
  || scopeChecksum !== APPROVED_VENUE_IMAGE_SCOPE_CHECKSUM
  || scopeVersion !== APPROVED_VENUE_IMAGE_SCOPE_VERSION
)) {
  throw new Error("Production Venue image acquisition Scope differs from the approved immutable 599 Venue contract.");
}
const executionLimit = boundedInteger("--execution-limit", decisions.length, 1, decisions.length);
const { data: prepared, error: prepareError } = await db.rpc("prepare_venue_image_discovery_scope", {
  p_scope_version: scopeVersion,
  p_scope_content: scopeContent,
  p_scope_checksum: scopeChecksum,
  p_expected_count: decisions.length,
  p_candidate_limit: VENUE_IMAGE_DISCOVERY_CANDIDATE_LIMIT,
  p_expected_target: target.expectedTarget,
});
if (prepareError) throw new Error(safeVenueImageOperationalError(prepareError, "Venue image Scope preparation"));
const scope = prepared as { scopeId: string; eligibleCount: number; insertedCount: number; existingCount: number };

const { data: commons, error: commonsError } = await db.from("data_sources").select("id").eq("key", "wikimedia_commons").single();
if (commonsError || !commons) throw new Error(safeVenueImageOperationalError(commonsError, "Wikimedia Commons source read"));
const contract = { scopeId: scope.scopeId, scopeVersion, scopeChecksum };
const staleRecovery = await recoverExpiredVenueImageDiscoveryRun(db, contract);
const runId = await createVenueImageDiscoveryRun(db, { ...contract, dataSourceId: commons.id });
const started = performance.now();
const deadline = started + maxDurationMinutes * 60_000;
const totals = { batches: 0, claimed: 0, completed: 0, noCandidate: 0, officialResearch: 0, retry: 0, permanentFailure: 0, partialSuccess: 0, candidatesAdded: 0, providerRequests: 0, providerFailures: 0 };

try {
  let checkpointReason = "window_exhausted";
  while (performance.now() < deadline) {
    const result = await consumeVenueImageDiscoveryBatch(db, {
      ...contract,
      runId,
      limit: batch,
      ordinalLimit: executionLimit,
      concurrency,
    });
    totals.batches += Number(result.claimed > 0);
    for (const key of Object.keys(result) as Array<keyof typeof result>) totals[key] += result[key];
    if (!result.claimed) {
      const retryDelay = await nextRetryDelay(db, scope.scopeId, executionLimit);
      if (retryDelay === null) break;
      if (performance.now() + retryDelay >= deadline) {
        checkpointReason = "runtime_budget_reached";
        break;
      }
      checkpointReason = "retry_backoff";
      await wait(Math.min(Math.max(retryDelay + 250, 1_000), 60_000));
    }
  }
  if (performance.now() >= deadline) checkpointReason = "runtime_budget_reached";
  const total = await countState(db, scope.scopeId);
  const completed = await countState(db, scope.scopeId, "completed", executionLimit);
  const noCandidate = await countState(db, scope.scopeId, "no_candidate", executionLimit);
  const officialResearch = await countState(db, scope.scopeId, "official_research", executionLimit);
  const permanentFailure = await countState(db, scope.scopeId, "permanent_failure", executionLimit);
  const pending = await countState(db, scope.scopeId, "pending", executionLimit);
  const retry = await countState(db, scope.scopeId, "retry", executionLimit);
  const processing = await countState(db, scope.scopeId, "processing", executionLimit);
  const terminal = completed + noCandidate + officialResearch + permanentFailure;
  if (terminal + pending + retry + processing !== executionLimit) {
    throw new Error("Venue image acquisition execution-window reconciliation failed.");
  }
  const executionComplete = pending + retry + processing === 0;
  const metrics = {
    ...totals,
    total,
    executionLimit,
    executionComplete,
    checkpointReason: executionComplete ? "window_terminal" : checkpointReason,
    terminal,
    completed,
    noCandidate,
    officialResearch,
    permanentFailure,
    pending,
    retry,
    processing,
    durationMs: Math.round(performance.now() - started),
    providerRequestCountKind: "estimated",
    providerResponseBytesKind: "not_measured",
    candidatePersistenceOnly: true,
    primaryMutation: false,
    storageMutation: false,
    rightsApproval: false,
    publicationMutation: false,
  };
  const { error } = await db.from("import_runs").update({
    status: executionComplete && !permanentFailure ? "completed" : "partial",
    finished_at: new Date().toISOString(),
    metrics: { ...metrics, scopeId: scope.scopeId, scopeVersion, scopeChecksum },
  }).eq("id", runId).eq("status", "running").select("id").single();
  if (error) throw new Error(safeVenueImageOperationalError(error, "Venue image run completion"));
  console.log(JSON.stringify({ target: target.label, runId, scopeVersion, scopeChecksum, scope, staleRecovery, ...metrics }));
} catch (error) {
  const message = safeVenueImageOperationalError(error, "Venue image discovery run");
  let cleanupFailure: unknown;
  try {
    await releaseVenueImageDiscoveryClaims(db, { runId, error });
    const { error: closeError } = await db.from("import_runs").update({ status: "failed", finished_at: new Date().toISOString(), error_count: 1, errors: [{ message }] })
      .eq("id", runId).eq("status", "running").select("id").single();
    if (closeError) throw new Error(safeVenueImageOperationalError(closeError, "Venue image run failure closeout"));
  } catch (cleanupError) {
    cleanupFailure = cleanupError;
  }
  if (cleanupFailure) throw new Error("Venue image discovery failed safely and cleanup did not complete. Provider output was suppressed.");
  throw new Error(message);
}
