#!/usr/bin/env -S npx vite-node -c vitest.config.ts
import { spawnSync } from "node:child_process";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getWikidataEntities } from "../src/lib/wikidata/client";
import {
  canonicalVenueImageScopeContent,
  discoverVenueImageCandidates,
  venueImageScopeChecksum,
} from "../src/lib/venue-enrichment/image-acquisition";
import { validateVenueImageIdentity } from "../src/lib/venue-enrichment/image-identity";
import { buildVenueImageIdentityCorrectionSql } from "../src/lib/venue-enrichment/image-identity-correction";

const TARGET_REF = "lqinmolonctddovltujy";
const VENUE_ID = "013f5846-b98f-4888-98d5-828f589a9534";
const VENUE_NAME = "Whitney Museum of American Art";
const VENUE_URL = "https://whitney.org/";
const WRONG_QID = "Q1065207";
const CORRECT_QID = "Q639791";
const WRONG_MATCH_ID = "185b4066-e7b6-42d5-a1ff-8e3dde0ab3f3";
const WRONG_IMAGE_ID = "3a861500-6935-409f-bdc0-e44732f87268";
const WRONG_IMAGE_FILE = "File:Thomas Richards.jpg";
const POLICY_VERSION = "2026-12-03.10";
const ELIGIBILITY_CHECKSUM = "a2ccf2b315504a0ca392ea142eebb2124f8ced100aa835eae49ab3b6bd31083a";

function fail(message: string): never {
  throw new Error(message);
}

function safeDatabaseFailureCategory(output: string) {
  const approvedGuardMessages = [
    "Venue identity correction global baseline mismatch",
    "Venue identity correction active policy mismatch",
    "Whitney Canonical precondition mismatch",
    "Whitney eligibility precondition mismatch",
    "Incorrect QID precondition mismatch",
    "Correct QID is owned by another Canonical",
    "Correct QID source ownership conflict",
    "Incorrect image Candidate precondition mismatch",
    "Correct image source ownership conflict",
    "Correct image Candidate carries a Human or Rights decision",
    "Venue identity correction postcondition failed",
    "Correct image Candidate postcondition failed",
    "Incorrect active image Candidate remains",
    "Venue identity correction crossed the approved mutation boundary",
  ];
  const guard = approvedGuardMessages.find((message) => output.includes(message));
  if (guard) return `guard:${guard}`;
  if (/unknown (?:flag|option)|unexpected argument/i.test(output)) return "cli_argument_mismatch";
  if (/column .* does not exist/i.test(output)) return "schema_column_mismatch";
  if (/relation .* does not exist/i.test(output)) return "schema_relation_mismatch";
  if (/operator does not exist/i.test(output)) return "schema_operator_mismatch";
  if (/invalid input value for enum/i.test(output)) return "schema_enum_mismatch";
  if (/duplicate key value violates unique constraint/i.test(output)) return "uniqueness_conflict";
  if (/permission denied|insufficient privilege/i.test(output)) return "database_permission_denied";
  if (/timed? ?out|deadline exceeded/i.test(output)) return "database_timeout";
  return "database_query_failed_unclassified";
}

function remoteSecret() {
  const result = spawnSync("npx", [
    "supabase", "projects", "api-keys", `--remote=${TARGET_REF}`,
    "--reveal", "--output", "json", "--log-level", "error",
  ], { encoding: "utf8", maxBuffer: 1024 * 1024 });
  if (result.status !== 0) fail("Production credential access failed safely");
  let records: Array<{ type?: string; name?: string; api_key?: string }>;
  try {
    records = JSON.parse(result.stdout) as typeof records;
  } catch {
    fail("Production credential metadata parse failed safely");
  }
  const value = records.find((record) => record.type === "secret" && record.name === "default")?.api_key;
  if (!value) fail("Production credential is unavailable");
  return value;
}

async function allRows<T>(
  load: (from: number, to: number) => Promise<{ data: T[] | null; error: { message: string } | null }>,
) {
  const output: T[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await load(from, from + 499);
    if (error) fail("Production reconciliation failed safely");
    output.push(...(data || []));
    if (!data || data.length < 500) break;
  }
  return output;
}

async function currentScopeChecksum(db: SupabaseClient) {
  const { data: policy, error: policyError } = await db.from("venue_eligibility_policy_activations")
    .select("policy_version,manifest_checksum")
    .eq("is_active", true)
    .not("activated_at", "is", null)
    .single();
  if (policyError || !policy) fail("Active Venue policy reconciliation failed safely");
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
  const ids = decisions.map((decision) => decision.venue_id);
  const qids = new Map<string, string[]>();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const { data, error } = await db.from("venue_external_match_candidates")
      .select("venue_id,external_id")
      .in("venue_id", ids.slice(offset, offset + 100))
      .eq("provider", "wikidata")
      .eq("status", "matched")
      .order("external_id", { ascending: true });
    if (error) fail("Venue identity reconciliation failed safely");
    for (const row of data || []) qids.set(row.venue_id, [...(qids.get(row.venue_id) || []), row.external_id]);
  }
  const content = canonicalVenueImageScopeContent({
    policyVersion: policy.policy_version,
    manifestChecksum: policy.manifest_checksum,
    venues: ids.map((venueId) => ({ venueId, qids: qids.get(venueId) || [] })),
  });
  return { count: ids.length, checksum: venueImageScopeChecksum(content) };
}

async function exactProductionBaseline(db: SupabaseClient) {
  const [{ data: venue, error: venueError }, { data: match, error: matchError }, { data: wrongImage, error: imageError }] = await Promise.all([
    db.from("venues").select("id,name,name_en,official_url,latitude,longitude,publication_status,is_active")
      .eq("id", VENUE_ID).single(),
    db.from("venue_external_match_candidates").select("id,venue_id,external_id,status")
      .eq("id", WRONG_MATCH_ID).single(),
    db.from("source_image_candidates")
      .select("id,stable_identifier,candidate_entity_id,review_status,rights_status,is_active,source_records!inner(venue_id)")
      .eq("id", WRONG_IMAGE_ID).single(),
  ]);
  if (venueError || matchError || imageError || !venue || !match || !wrongImage) {
    fail("Whitney Production baseline could not be read safely");
  }
  if (venue.id !== VENUE_ID || venue.name !== VENUE_NAME || venue.official_url !== VENUE_URL
    || venue.publication_status !== "draft" || venue.is_active !== true
    || match.venue_id !== VENUE_ID || match.external_id !== WRONG_QID
    || !["matched", "rejected"].includes(match.status)
    || wrongImage.stable_identifier !== WRONG_IMAGE_FILE
    || wrongImage.candidate_entity_id !== WRONG_QID
    || wrongImage.rights_status !== "needs_review") {
    fail("Whitney Production baseline differs from the approved correction envelope");
  }
  return venue;
}

const entities = await getWikidataEntities([WRONG_QID, CORRECT_QID]);
const wrongEntity = entities.find((entity) => entity.id === WRONG_QID);
const correctEntity = entities.find((entity) => entity.id === CORRECT_QID);
if (!wrongEntity || !correctEntity) fail("Wikidata identity evidence is unavailable");

const staticVenue = {
  id: VENUE_ID,
  name: VENUE_NAME,
  name_en: VENUE_NAME,
  official_url: VENUE_URL,
  latitude: null,
  longitude: null,
};
const wrongValidation = validateVenueImageIdentity({
  name: staticVenue.name,
  nameEn: staticVenue.name_en,
  officialUrl: staticVenue.official_url,
}, wrongEntity);
const correctValidation = validateVenueImageIdentity({
  name: staticVenue.name,
  nameEn: staticVenue.name_en,
  officialUrl: staticVenue.official_url,
}, correctEntity);
if (wrongValidation.valid || wrongValidation.reason !== "human_identity") {
  fail("Incorrect QID is not the approved Human-identity contradiction");
}
if (!correctValidation.valid) fail("Correct QID does not satisfy the Venue identity guard");

const discovery = await discoverVenueImageCandidates({ venue: staticVenue, qids: [CORRECT_QID] });
const correctionCandidates = discovery.candidates
  .filter((candidate) => candidate.discoverySource === "wikidata_p18")
  .slice(0, 3);
if (discovery.outcome !== "completed" || !correctionCandidates.length || correctionCandidates.length > 3) {
  fail("Correct QID did not produce the approved bounded Candidate result");
}

if (process.argv.includes("--validate-only")) {
  console.log(JSON.stringify({
    mode: "validate-only",
    wrongIdentity: wrongValidation.reason,
    correctIdentitySignals: correctValidation.signals,
    candidateCount: correctionCandidates.length,
    candidateFiles: correctionCandidates.map((candidate) => candidate.fileTitle),
    mutation: 0,
  }));
  process.exit(0);
}
if (!process.argv.includes("--prod")) fail("Remote correction requires --prod");

const db = createClient(`https://${TARGET_REF}.supabase.co`, remoteSecret(), {
  auth: { persistSession: false, autoRefreshToken: false },
});
const venue = await exactProductionBaseline(db);
const beforeScope = await currentScopeChecksum(db);

const { count: venueCount, error: venueCountError } = await db.from("venues").select("id", { count: "exact", head: true });
const { count: keepCount, error: keepCountError } = await db.from("venue_eligibility_decisions")
  .select("id", { count: "exact", head: true }).eq("is_current", true).eq("decision", "keep");
if (venueCountError || keepCountError || venueCount !== 4_974 || keepCount !== 599) {
  fail("Production global baseline differs from the approved correction envelope");
}

if (!process.argv.includes("--apply")) {
  console.log(JSON.stringify({
    mode: "production-preflight",
    target: TARGET_REF,
    venueId: VENUE_ID,
    beforeScope,
    wrongIdentity: wrongValidation.reason,
    correctIdentitySignals: correctValidation.signals,
    candidateCount: correctionCandidates.length,
    candidateFiles: correctionCandidates.map((candidate) => candidate.fileTitle),
    mutation: 0,
  }));
  process.exit(0);
}

const sql = buildVenueImageIdentityCorrectionSql({
  venueId: VENUE_ID,
  venueName: VENUE_NAME,
  venueOfficialUrl: VENUE_URL,
  wrongQid: WRONG_QID,
  correctQid: CORRECT_QID,
  wrongMatchCandidateId: WRONG_MATCH_ID,
  wrongImageCandidateId: WRONG_IMAGE_ID,
  wrongImageFileTitle: WRONG_IMAGE_FILE,
  correctEntity: correctEntity.raw as Record<string, unknown>,
  correctLabelJa: correctEntity.labelJa,
  correctLabelEn: correctEntity.labelEn,
  correctOfficialUrl: correctEntity.officialUrl,
  correctLatitude: correctEntity.latitude,
  correctLongitude: correctEntity.longitude,
  correctImageFileTitle: correctEntity.imageFileTitle,
  candidates: correctionCandidates,
  expectedVenueCount: venueCount,
  expectedKeepCount: keepCount,
  policyVersion: POLICY_VERSION,
  eligibilityChecksum: ELIGIBILITY_CHECKSUM,
});
const applied = spawnSync("npx", [
  "supabase", "db", "query", `--remote=${TARGET_REF}`, "--yes", "--output", "json", sql,
], { encoding: "utf8", maxBuffer: 2 * 1024 * 1024 });
if (applied.status !== 0) {
  const category = safeDatabaseFailureCategory(`${applied.stdout}\n${applied.stderr}`);
  fail(`Whitney correction transaction failed safely (${category})`);
}

const [{ data: matches, error: matchError }, { data: imageRows, error: imageError }] = await Promise.all([
  db.from("venue_external_match_candidates").select("external_id,status")
    .eq("venue_id", VENUE_ID).eq("provider", "wikidata").in("external_id", [WRONG_QID, CORRECT_QID]),
  db.from("source_records").select("id,source_image_candidates(stable_identifier,candidate_entity_id,review_status,rights_status,is_active)")
    .eq("venue_id", VENUE_ID),
]);
if (matchError || imageError) fail("Whitney correction post-read failed safely");
const candidates = (imageRows || []).flatMap((row) => row.source_image_candidates || []);
const wrongActive = candidates.filter((candidate) => candidate.candidate_entity_id === WRONG_QID && candidate.is_active).length;
const correctActive = candidates.filter((candidate) => candidate.candidate_entity_id === CORRECT_QID
  && candidate.is_active && candidate.review_status === "unreviewed" && candidate.rights_status === "needs_review");
if (!matches?.some((match) => match.external_id === WRONG_QID && match.status === "rejected")
  || !matches?.some((match) => match.external_id === CORRECT_QID && match.status === "matched")
  || wrongActive !== 0 || correctActive.length !== correctionCandidates.length) {
  fail("Whitney correction postcondition failed safely");
}
const afterScope = await currentScopeChecksum(db);
if (afterScope.count !== 599 || afterScope.checksum === beforeScope.checksum) {
  fail("Corrected Venue identity Scope checksum reconciliation failed");
}

console.log(JSON.stringify({
  mode: "production-apply",
  target: TARGET_REF,
  venueId: venue.id,
  canonicalPreserved: true,
  wrongQidStatus: "rejected",
  correctQidStatus: "matched",
  wrongActiveCandidates: wrongActive,
  correctCandidateCount: correctActive.length,
  correctCandidateFiles: correctActive.map((candidate) => candidate.stable_identifier),
  beforeScope,
  afterScope,
  primaryMutation: 0,
  rightsApprovalMutation: 0,
  storageMutation: 0,
  publicationMutation: 0,
}));
