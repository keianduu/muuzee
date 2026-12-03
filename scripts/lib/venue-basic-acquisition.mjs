import { createHash } from "node:crypto";
import { venueBasicAcquisitionChecksum } from "../build-venue-basic-acquisition.mjs";

export const VENUE_BASIC_ACQUISITION_SCOPE = "order34425-basic-venue-acquisition";
export const VENUE_BASIC_ACQUISITION_VERSION = "2026-12-03.2-execution";
export const VENUE_BASIC_ACQUISITION_CHECKSUM = "d70ad36e62f8ecabfac852ddd70b96fbe0637b5c7ef8a5104887a2dba78bac78";
export const VENUE_BASIC_PROD_REF = "lqinmolonctddovltujy";
export const VENUE_BASIC_STG_REF = "steibqgeoqcsfsafaqcv";
export const VENUE_ELIGIBILITY_POLICY = "2026-12-03.10";
export const VENUE_ELIGIBILITY_CHECKSUM = "a2ccf2b315504a0ca392ea142eebb2124f8ced100aa835eae49ab3b6bd31083a";

const MUTATING_CLASSIFICATIONS = new Set(["new_draft_acquisition", "existing_review_to_keep"]);
const PROVENANCE_FIELDS = [
  ["name", "name"],
  ["name_en", "nameEn"],
  ["venue_type", "venueType"],
  ["country_code", "countryCode"],
  ["region", "region"],
  ["city", "city"],
  ["postal_code", "postalCode"],
  ["address", "address"],
  ["official_url", "officialUrl"],
];

function fail(message) {
  throw new Error(message);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function normalizeVenueSearchKey(value) {
  const normalized = String(value || "").normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("en-US");
  return normalized || null;
}

export function validateVenueBasicAcquisitionManifest(manifest) {
  if (manifest.scope !== VENUE_BASIC_ACQUISITION_SCOPE
    || manifest.version !== VENUE_BASIC_ACQUISITION_VERSION
    || manifest.manifestChecksum !== VENUE_BASIC_ACQUISITION_CHECKSUM) {
    fail("Venue basic acquisition manifest identity mismatch");
  }
  if (manifest.activeEligibilityPolicy?.version !== VENUE_ELIGIBILITY_POLICY
    || manifest.activeEligibilityPolicy?.checksum !== VENUE_ELIGIBILITY_CHECKSUM) {
    fail("Venue basic acquisition eligibility policy mismatch");
  }
  if (manifest.target?.productionProjectRef !== VENUE_BASIC_PROD_REF
    || manifest.target?.stgProjectRef !== VENUE_BASIC_STG_REF) {
    fail("Venue basic acquisition target contract mismatch");
  }
  if (!Array.isArray(manifest.records) || manifest.records.length !== 37
    || new Set(manifest.records.map((record) => record.candidateId)).size !== 37) {
    fail("Venue basic acquisition must contain the exact 37-candidate scope");
  }
  const checksum = venueBasicAcquisitionChecksum(manifest.version, manifest.proposalChecksum, manifest.records);
  if (checksum !== manifest.manifestChecksum) fail("Venue basic acquisition checksum mismatch");
  const counts = Object.fromEntries([
    "new_draft_acquisition",
    "existing_review_to_keep",
    "existing_keep_reuse",
    "deferred_ambiguous",
    "no_acquisition",
  ].map((classification) => [classification, manifest.records.filter((record) => record.classification === classification).length]));
  if (counts.new_draft_acquisition !== 28 || counts.existing_review_to_keep !== 2
    || counts.existing_keep_reuse !== 4 || counts.deferred_ambiguous !== 1 || counts.no_acquisition !== 2) {
    fail("Venue basic acquisition partition mismatch");
  }
  return counts;
}

export function validateVenueBasicTarget({ target, supabaseUrl, apply }) {
  const hostname = new URL(supabaseUrl).hostname;
  if (target === "prod" && hostname !== `${VENUE_BASIC_PROD_REF}.supabase.co`) fail("Exact Production Supabase target is required");
  if (target === "stg" && hostname !== `${VENUE_BASIC_STG_REF}.supabase.co`) fail("Exact STG Supabase target is required");
  if (target === "local" && !["127.0.0.1", "localhost"].includes(hostname)) fail("LOCAL target must use loopback Supabase");
  if (apply && !["prod", "stg", "local"].includes(target)) fail("Unknown mutation target");
  return hostname;
}

export function mutationWindow(manifest, start, limit) {
  const records = manifest.records.filter((record) => MUTATING_CLASSIFICATIONS.has(record.classification));
  if (!Number.isSafeInteger(start) || start < 0 || start > records.length) fail("Invalid acquisition start offset");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 30) fail("Acquisition limit must be from 1 to 30");
  return records.slice(start, start + limit);
}

export function venueCreationEventKey(manifest, record) {
  return `order34425:${manifest.manifestChecksum}:create:${record.candidateId}`;
}

export function venuePromotionEventKey(manifest, record) {
  return `order34425:${manifest.manifestChecksum}:promote:${record.candidateId}`;
}

function sourcePayload(manifest, record) {
  return {
    order: "344.25",
    scope: manifest.scope,
    version: manifest.version,
    checksum: manifest.manifestChecksum,
    candidateId: record.candidateId,
    canonical: record.canonical,
    wikidataQid: record.wikidataQid,
    evidenceUrls: record.evidenceUrls,
  };
}

function canonicalVenueValues(record) {
  const value = record.canonical;
  return {
    slug: value.slug,
    name: value.name,
    name_en: value.nameEn,
    venue_type: value.venueType,
    postal_code: value.postalCode,
    prefecture: value.region,
    region: value.region,
    city: value.city,
    address: value.address,
    normalized_name: normalizeVenueSearchKey(value.name),
    normalized_address: normalizeVenueSearchKey(value.address),
    official_url: value.officialUrl,
    country_code: value.countryCode,
    publication_status: "draft",
    is_active: true,
  };
}

async function must(result, label) {
  const resolved = await result;
  if (resolved.error) throw new Error(`${label}: ${resolved.error.message || "database operation failed"}`);
  return resolved;
}

async function exactCount(db, table, column, value) {
  const result = await must(db.from(table).select(column, { count: "exact", head: true }).eq(column, value), `Count ${table}.${column}`);
  if (!Number.isSafeInteger(result.count) || result.count < 0) fail(`Invalid protected relation count for ${table}.${column}`);
  return result.count;
}

export async function relationSnapshot(db, protectedRelations, venueId) {
  const entries = await Promise.all(Object.keys(protectedRelations).map(async (key) => {
    const index = key.lastIndexOf(".");
    if (index < 1) fail(`Invalid protected relation key: ${key}`);
    const table = key.slice(0, index);
    const column = key.slice(index + 1);
    return [key, await exactCount(db, table, column, venueId)];
  }));
  return Object.fromEntries(entries);
}

function protectedRelationEqual(expected, actual) {
  for (const [key, value] of Object.entries(expected)) {
    // Eligibility decisions are an append-only ledger. Its historical row
    // count legitimately grows on policy transitions and Human overrides;
    // current-decision identity is verified separately below.
    if (key === "venue_eligibility_decisions.venue_id") continue;
    if (actual[key] !== value) fail(`Protected relation changed for ${key}: expected ${value}, received ${actual[key]}`);
  }
}

async function assertActivePolicy(db) {
  const { data } = await must(db.from("venue_eligibility_policy_activations")
    .select("policy_version,manifest_checksum,is_active,activated_at")
    .eq("is_active", true).not("activated_at", "is", null), "Read active Venue eligibility policy");
  if (!Array.isArray(data) || data.length !== 1
    || data[0].policy_version !== VENUE_ELIGIBILITY_POLICY
    || data[0].manifest_checksum !== VENUE_ELIGIBILITY_CHECKSUM) {
    fail("Active Venue eligibility policy is not exact v10");
  }
}

async function assertProductionBaseline(db, manifest, { allowPartial = false } = {}) {
  const { count: venues } = await must(db.from("venues").select("id", { count: "exact", head: true }), "Count Venue baseline");
  const counts = {};
  for (const decision of ["keep", "review", "exclude"]) {
    const result = await must(db.from("venue_eligibility_decisions").select("id", { count: "exact", head: true })
      .eq("is_current", true).eq("decision", decision), `Count ${decision} eligibility baseline`);
    counts[decision] = result.count;
  }
  const baseline = manifest.baseline;
  const expected = manifest.expectedProduction;
  const exactBaseline = venues === baseline.physicalVenues && counts.keep === baseline.keep
    && counts.review === baseline.review && counts.exclude === baseline.exclude;
  const exactFinal = venues === expected.physicalVenues && counts.keep === expected.keep
    && counts.review === expected.review && counts.exclude === expected.exclude;
  const boundedPartial = allowPartial
    && venues >= baseline.physicalVenues && venues <= expected.physicalVenues
    && counts.keep >= baseline.keep && counts.keep <= expected.keep
    && counts.review >= expected.review && counts.review <= baseline.review
    && counts.exclude === baseline.exclude
    && venues - baseline.physicalVenues === counts.keep - baseline.keep - (baseline.review - counts.review);
  if (!exactBaseline && !exactFinal && !boundedPartial) fail("Production Venue baseline is outside the approved acquisition envelope");
  return { venues, ...counts, exactBaseline, exactFinal, boundedPartial };
}

async function sourceForRecord(db, sourceId, externalId) {
  const { data } = await must(db.from("source_records")
    .select("id,venue_id,source_url,raw_payload,checksum")
    .eq("data_source_id", sourceId).eq("external_id", externalId).maybeSingle(), `Read source ${externalId}`);
  return data || null;
}

async function assertNoIdentityCollision(db, record, replayVenueId = null) {
  const normalized = [record.canonical.name, record.canonical.nameEn, record.canonical.officialUrl]
    .map(normalizeVenueSearchKey).filter(Boolean);
  const { data } = await must(db.from("venue_search_keys").select("venue_id,key_type,normalized_value")
    .in("normalized_value", [...new Set(normalized)]), `Resolve ${record.candidateId} identity`);
  const collisions = (data || []).filter((row) => row.venue_id !== replayVenueId);
  if (collisions.length) fail(`Identity collision requires review for ${record.candidateId}`);
}

async function ensureSourceAndProvenance(db, manifest, record, venueId, sourceId) {
  const payload = sourcePayload(manifest, record);
  const checksum = sha256(JSON.stringify(payload));
  const existing = await sourceForRecord(db, sourceId, record.acquisitionSource.externalId);
  if (existing && existing.venue_id !== venueId) fail(`Source identity ownership mismatch for ${record.candidateId}`);
  if (existing && (existing.checksum !== checksum || existing.source_url !== record.canonical.officialUrl
    || JSON.stringify(existing.raw_payload) !== JSON.stringify(payload))) {
    fail(`Source replay checksum mismatch for ${record.candidateId}`);
  }
  const source = existing || (await must(db.from("source_records").insert({
    data_source_id: sourceId,
    external_id: record.acquisitionSource.externalId,
    venue_id: venueId,
    source_url: record.canonical.officialUrl,
    raw_payload: payload,
    checksum,
    fetched_at: new Date().toISOString(),
  }).select("id,venue_id").single(), `Persist source ${record.candidateId}`)).data;
  if (!source || source.venue_id !== venueId) fail(`Source settlement failed for ${record.candidateId}`);

  const { data: prior } = await must(db.from("venue_field_sources")
    .select("id,field_name,value_snapshot,source_record_id,is_current")
    .eq("venue_id", venueId).eq("source_record_id", source.id), `Read provenance ${record.candidateId}`);
  const byField = new Map((prior || []).map((row) => [row.field_name, row]));
  for (const [fieldName, canonicalKey] of PROVENANCE_FIELDS) {
    const value = record.canonical[canonicalKey];
    if (value === null || value === undefined || value === "") continue;
    const found = byField.get(fieldName);
    if (found) {
      if (JSON.stringify(found.value_snapshot) !== JSON.stringify(value) || found.is_current !== true) {
        fail(`Provenance replay mismatch for ${record.candidateId}.${fieldName}`);
      }
      continue;
    }
    await must(db.from("venue_field_sources").insert({
      venue_id: venueId,
      field_name: fieldName,
      source: "official_website",
      source_url: record.canonical.officialUrl,
      source_record_id: source.id,
      value_snapshot: value,
      generated_by_ai: false,
      review_status: "applied",
      is_current: true,
    }), `Persist provenance ${record.candidateId}.${fieldName}`);
  }

  if (record.wikidataQid) {
    const { data: priorCandidate } = await must(db.from("venue_external_match_candidates")
      .select("id,status,official_url")
      .eq("venue_id", venueId).eq("provider", "wikidata").eq("external_id", record.wikidataQid).maybeSingle(),
    `Read Wikidata identity ${record.candidateId}`);
    if (priorCandidate && (priorCandidate.status !== "matched" || priorCandidate.official_url !== record.canonical.officialUrl)) {
      fail(`Wikidata identity replay mismatch for ${record.candidateId}`);
    }
    if (!priorCandidate) {
      await must(db.from("venue_external_match_candidates").insert({
        venue_id: venueId,
        provider: "wikidata",
        external_id: record.wikidataQid,
        label_ja: record.canonical.name,
        label_en: record.canonical.nameEn,
        official_url: record.canonical.officialUrl,
        confidence: 1,
        match_reasons: ["human_approved_order34425_identity"],
        status: "matched",
        raw_payload: { qid: record.wikidataQid, evidenceUrls: record.evidenceUrls, scope: manifest.scope },
        last_seen_at: new Date().toISOString(),
      }), `Persist Wikidata identity ${record.candidateId}`);
    }
  }
}

async function applyNewDraft(db, manifest, record, sourceId, apply) {
  const eventKey = venueCreationEventKey(manifest, record);
  const { data: event } = await must(db.from("venue_eligibility_decisions")
    .select("venue_id,source_key,external_id,decision,policy_version,manifest_checksum,decision_origin")
    .eq("event_key", eventKey).maybeSingle(), `Read creation event ${record.candidateId}`);
  const existingSource = await sourceForRecord(db, sourceId, record.acquisitionSource.externalId);
  const replayVenueId = event?.venue_id || existingSource?.venue_id || null;
  if ((event?.venue_id || null) !== (existingSource?.venue_id || null) && event && existingSource) {
    fail(`Creation event/source ownership mismatch for ${record.candidateId}`);
  }
  await assertNoIdentityCollision(db, record, replayVenueId);
  if (!apply) return { candidateId: record.candidateId, action: replayVenueId ? "replay" : "create", venueId: replayVenueId };

  const { data: created } = await must(db.rpc("create_venue_with_eligibility", {
    p_values: canonicalVenueValues(record),
    p_source_key: record.acquisitionSource.key,
    p_external_id: record.acquisitionSource.externalId,
    p_reason_code: "human_approved_basic_acquisition",
    p_evidence: {
      order: "344.25",
      scope: manifest.scope,
      executionManifestChecksum: manifest.manifestChecksum,
      candidateId: record.candidateId,
      evidenceUrls: record.evidenceUrls,
      publicationStatus: "draft",
    },
    p_policy_version: VENUE_ELIGIBILITY_POLICY,
    p_manifest_checksum: VENUE_ELIGIBILITY_CHECKSUM,
    p_decision_origin: "manual_admin_creation",
    p_event_key: eventKey,
  }), `Create Venue ${record.candidateId}`);
  const venueId = created?.id;
  if (!venueId) fail(`Creation did not return a Venue for ${record.candidateId}`);
  await ensureSourceAndProvenance(db, manifest, record, venueId, sourceId);
  const { data: venue } = await must(db.from("venues").select("id,publication_status,is_active,name,official_url")
    .eq("id", venueId).single(), `Verify Venue ${record.candidateId}`);
  if (venue.publication_status !== "draft" || venue.is_active !== true
    || venue.name !== record.canonical.name || venue.official_url !== record.canonical.officialUrl) {
    fail(`Created Venue postcondition failed for ${record.candidateId}`);
  }
  return { candidateId: record.candidateId, action: replayVenueId ? "reconciled" : "created", venueId };
}

async function applyReviewPromotion(db, manifest, record, apply) {
  const eventKey = venuePromotionEventKey(manifest, record);
  const before = await relationSnapshot(db, record.protectedRelations, record.venueId);
  const { data: current } = await must(db.from("venue_eligibility_decisions")
    .select("id,decision,decision_origin,event_key,policy_version,manifest_checksum")
    .eq("venue_id", record.venueId).eq("is_current", true).single(), `Read current eligibility ${record.candidateId}`);
  const replay = current.event_key === eventKey;
  if (!replay && current.decision_origin === "human_override") fail(`Existing Human override must be preserved for ${record.candidateId}`);
  if (!replay && current.decision !== "review") fail(`Review promotion precondition failed for ${record.candidateId}`);
  protectedRelationEqual(record.protectedRelations, before);
  if (!apply) return { candidateId: record.candidateId, action: replay ? "replay" : "promote", venueId: record.venueId };

  await must(db.rpc("record_venue_eligibility_decision", {
    p_venue_id: record.venueId,
    p_source_key: record.acquisitionSource.key,
    p_external_id: record.acquisitionSource.externalId,
    p_decision: "keep",
    p_reason_code: record.reasonCode,
    p_evidence: {
      order: "344.25",
      scope: manifest.scope,
      executionManifestChecksum: manifest.manifestChecksum,
      candidateId: record.candidateId,
      evidenceUrls: record.evidenceUrls,
    },
    p_policy_version: VENUE_ELIGIBILITY_POLICY,
    p_manifest_checksum: VENUE_ELIGIBILITY_CHECKSUM,
    p_decision_origin: "human_override",
    p_event_key: eventKey,
  }), `Promote Review Venue ${record.candidateId}`);
  const after = await relationSnapshot(db, record.protectedRelations, record.venueId);
  protectedRelationEqual(record.protectedRelations, after);
  const { data: final } = await must(db.from("venue_eligibility_decisions")
    .select("decision,event_key,is_current").eq("venue_id", record.venueId).eq("is_current", true).single(), `Verify promotion ${record.candidateId}`);
  if (final.decision !== "keep" || final.event_key !== eventKey) fail(`Review promotion postcondition failed for ${record.candidateId}`);
  return { candidateId: record.candidateId, action: replay ? "replayed" : "promoted", venueId: record.venueId };
}

async function verifyKeepReuse(db, record) {
  const before = await relationSnapshot(db, record.protectedRelations, record.venueId);
  protectedRelationEqual(record.protectedRelations, before);
  const { data } = await must(db.from("venue_eligibility_decisions").select("decision,is_current")
    .eq("venue_id", record.venueId).eq("is_current", true).single(), `Verify Keep reuse ${record.candidateId}`);
  if (data.decision !== "keep") fail(`Existing Keep reuse failed for ${record.candidateId}`);
  return { candidateId: record.candidateId, action: "reused", venueId: record.venueId };
}

export async function runVenueBasicAcquisition(db, manifest, options) {
  const counts = validateVenueBasicAcquisitionManifest(manifest);
  await assertActivePolicy(db);
  const baseline = options.target === "prod"
    ? await assertProductionBaseline(db, manifest, { allowPartial: true })
    : null;
  const { data: source } = await must(db.from("data_sources").select("id,key").eq("key", "official_website").single(), "Read official Website source");
  const window = mutationWindow(manifest, options.start, options.limit);
  const results = [];
  for (const record of window) {
    if (record.classification === "new_draft_acquisition") {
      results.push(await applyNewDraft(db, manifest, record, source.id, options.apply));
    } else {
      results.push(await applyReviewPromotion(db, manifest, record, options.apply));
    }
  }
  for (const record of manifest.records.filter((item) => item.classification === "existing_keep_reuse")) {
    results.push(await verifyKeepReuse(db, record));
  }
  const final = options.target === "prod"
    ? await assertProductionBaseline(db, manifest, { allowPartial: !options.expectComplete })
    : null;
  if (options.expectComplete && !final?.exactFinal) fail("Production final acquisition counts are incomplete");
  return {
    mode: options.apply ? "apply" : "dry-run",
    target: options.target,
    manifestVersion: manifest.version,
    manifestChecksum: manifest.manifestChecksum,
    counts,
    start: options.start,
    limit: options.limit,
    selected: window.length,
    results,
    baseline,
    final,
    safeguards: {
      scopeExpansion: 0,
      migration: 0,
      venueDeletion: 0,
      publication: 0,
      worksMutation: 0,
      imageAcquisition: 0,
    },
  };
}
