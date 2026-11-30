#!/usr/bin/env -S npx vite-node
import { createClient } from "@supabase/supabase-js";
import { setTimeout as delay } from "node:timers/promises";
import { runWorkInitialAcquisitionBatch } from "../src/lib/work-collection/acquisition";
import { decideWorkAcquisitionIdle, validateWorkAcquisitionTarget } from "./lib/work-acquisition-target";

function option(name: string, fallback = "") {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const target = process.argv.includes("--prod") ? "prod" : process.argv.includes("--stg") ? "stg" : "local";
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const projectRef = target === "prod" ? process.env.MUUZEE_PROD_PROJECT_REF : target === "stg" ? process.env.MUUZEE_STG_PROJECT_REF : undefined;
if (!serviceRole) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required");
const db = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
const scopeVersion = option("--scope-version");
const scopeChecksum = option("--scope-checksum");
const { data: scope, error } = await db.from("work_acquisition_scopes")
  .select("id,scope_name,version,checksum,item_count,candidate_cap")
  .eq("scope_name", "production-apj-work-foundation")
  .eq("version", scopeVersion).eq("checksum", scopeChecksum).single();
if (error || !scope) throw error || new Error("Exact Work acquisition scope is missing");
const contract = validateWorkAcquisitionTarget({
  target,
  projectRef,
  supabaseUrl,
  phase: option("--phase"),
  scope,
  batch: Number(option("--batch", "20")),
});
const maxDurationMinutes = Number(option("--max-duration-minutes", "120"));
if (!Number.isFinite(maxDurationMinutes) || maxDurationMinutes < 1 || maxDurationMinutes > 720) {
  throw new Error("--max-duration-minutes must be from 1 to 720");
}
const deadline = performance.now() + maxDurationMinutes * 60_000;
let batches = 0;
let retryWaits = 0;
const totals = { claimed: 0, processed: 0, candidates: 0, adopted: 0, review: 0, retries: 0, providerRequests: 0, providerResponseBytes: 0, dbRequests: 0 };
while (performance.now() < deadline) {
  const result = await runWorkInitialAcquisitionBatch(db, {
    scopeId: scope.id,
    scopeVersion: scope.version,
    scopeChecksum: scope.checksum,
    rankMin: contract.rankMin,
    rankMax: contract.rankMax,
    limit: contract.batch,
  });
  batches += 1;
  for (const key of Object.keys(totals) as Array<keyof typeof totals>) totals[key] += Number(result[key] || 0);
  if (result.claimed === 0) {
    const { data: phaseRows, error: phaseError } = await db.from("work_acquisition_inventory")
      .select("state,next_attempt_at")
      .eq("scope_id", scope.id).gte("rank", contract.rankMin).lte("rank", contract.rankMax);
    if (phaseError || !phaseRows) throw phaseError || new Error("Work acquisition phase state lookup failed");
    totals.dbRequests += 1;
    const terminal = phaseRows.filter((row) => ["processed", "review", "invalid"].includes(row.state)).length;
    const pendingRows = phaseRows.filter((row) => row.state === "pending");
    const nextAttemptAt = pendingRows.map((row) => row.next_attempt_at).filter(Boolean).sort()[0] ?? null;
    const decision = decideWorkAcquisitionIdle({
      terminal,
      expected: contract.rankMax - contract.rankMin + 1,
      pending: pendingRows.length,
      processing: phaseRows.filter((row) => row.state === "processing").length,
      nextAttemptAt,
      nowMs: Date.now(),
      deadlineMs: Date.now() + Math.max(0, deadline - performance.now()),
    });
    if (decision.action === "complete") break;
    if (decision.action === "fail") {
      throw new Error(`Work acquisition cannot make safe progress (${decision.reason})`);
    }
    retryWaits += 1;
    console.log(JSON.stringify({ event: "work-acquisition-retry-wait", phase: contract.phase,
      waitMs: decision.waitMs, pending: pendingRows.length, terminal }));
    await delay(decision.waitMs);
    continue;
  }
  console.log(JSON.stringify({ event: "work-acquisition-batch", phase: contract.phase, batch: batches,
    claimed: result.claimed, processed: result.processed, candidates: result.candidates,
    adopted: result.adopted, review: result.review, retries: result.retries }));
}
if (performance.now() >= deadline) throw new Error("Work acquisition exceeded its finite runtime budget");
const { count: terminal, error: terminalError } = await db.from("work_acquisition_inventory")
  .select("id", { count: "exact", head: true }).eq("scope_id", scope.id)
  .gte("rank", contract.rankMin).lte("rank", contract.rankMax).in("state", ["processed", "review", "invalid"]);
if (terminalError) throw terminalError;
console.log(JSON.stringify({ target, phase: contract.phase, scopeVersion: scope.version, scopeChecksum: scope.checksum,
  rankMin: contract.rankMin, rankMax: contract.rankMax, terminal, expected: contract.rankMax - contract.rankMin + 1,
  batches, retryWaits, ...totals, imageAcquisitionExecuted: false, publicationExecuted: false }));
const expected = contract.rankMax - contract.rankMin + 1;
if (terminal !== expected) {
  throw new Error(`Work acquisition phase remains incomplete (${terminal}/${expected}); resume with the same immutable scope and phase`);
}
