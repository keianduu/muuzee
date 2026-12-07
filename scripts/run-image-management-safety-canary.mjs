import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const STG_PROJECT_REF = "steibqgeoqcsfsafaqcv";
const BUCKET = "exhibition-images";
const ACTOR_ID = "34450000-0000-4445-8445-000000000001";
const POLICY_VERSION = "2026-12-07.1";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZcVwAAAAASUVORK5CYII=", "base64");

function exactTarget(target, rawUrl, projectRef) {
  const url = new URL(rawUrl);
  if (target === "local") {
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Image safety canary LOCAL target mismatch");
  } else if (target === "stg") {
    if (projectRef !== STG_PROJECT_REF || !url.hostname.startsWith(`${STG_PROJECT_REF}.`)) throw new Error("Image safety canary STG target mismatch");
  } else throw new Error("Only --local or --stg is allowed");
  return url;
}

function assertResult(error, message) {
  if (error) {
    const code = typeof error.code === "string" ? error.code : "provider_error";
    const safeMessage = typeof error.message === "string"
      ? error.message.replace(/[\r\n\t]+/g, " ").replace(/(?:eyJ|sb_(?:secret|publishable)_)[A-Za-z0-9._-]+/g, "[redacted]").slice(0, 240)
      : "request_failed";
    const wrapped = new Error(`${message}: ${code} ${safeMessage}`);
    wrapped.providerCode = /^[A-Z0-9_]{1,16}$/.test(code) ? code : "UNCLASSIFIED";
    throw wrapped;
  }
}

async function one(db, table, values) {
  const { data, error } = await db.from(table).insert(values).select("id").single();
  assertResult(error, `${table} fixture insert failed`);
  return data.id;
}

async function rpc(db, name, values) {
  const { data, error } = await db.rpc(name, values);
  assertResult(error, `${name} failed`);
  return data;
}

export async function runImageManagementSafetyCanary({ db, target }) {
  const prefix = `order3445-${target}-${randomUUID()}`;
  const ownerIds = {};
  const sourceIds = [];
  const storagePaths = [];
  const summary = { target: target.toUpperCase(), entities: {}, cleanup: false, existingDataPreserved: false };
  const sourceKey = `${prefix}-source`;
  const sourceId = await one(db, "data_sources", { key: sourceKey, name: "Order 344.5 synthetic image source", base_url: "https://commons.wikimedia.org", terms_url: "https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia", metadata_license: "Synthetic fixture only" });
  const before = {};
  for (const table of ["venues", "artists", "works", "media_assets", "source_image_candidates"]) {
    const { count, error } = await db.from(table).select("id", { count: "exact", head: true });
    assertResult(error, `${table} baseline failed`);
    before[table] = count || 0;
  }

  try {
    ownerIds.venues = await one(db, "venues", { slug: `${prefix}-venue`, name: "Order 344.5 Synthetic Venue", normalized_name: prefix.replaceAll("-", ""), venue_type: "museum", publication_status: "draft" });
    ownerIds.artists = await one(db, "artists", { slug: `${prefix}-artist`, name: "Order 344.5 Synthetic Artist", publication_status: "draft" });
    ownerIds.works = await one(db, "works", { slug: `${prefix}-work`, title: "Order 344.5 Synthetic Work", publication_status: "draft" });
    const { error: artistRelationError } = await db.from("work_artists").insert({ work_id: ownerIds.works, artist_id: ownerIds.artists, role: "artist", source: "manual", visibility_status: "public" });
    assertResult(artistRelationError, "Synthetic Work Artist relation failed");
    const { error: holdingError } = await db.from("collection_holdings").insert({ work_id: ownerIds.works, venue_id: ownerIds.venues, holding_type: "collection", source: "manual", visibility_status: "public" });
    assertResult(holdingError, "Synthetic Work holding failed");

    for (const entity of ["venues", "artists", "works"]) {
      const ownerKey = entity === "venues" ? "venue_id" : entity === "artists" ? "artist_id" : "work_id";
      const recordId = await one(db, "source_records", { data_source_id: sourceId, external_id: `${prefix}-${entity}`, [ownerKey]: ownerIds[entity], source_url: `https://commons.wikimedia.org/wiki/Category:${prefix}`, raw_payload: { fixture: true, order: "344.5", target }, checksum: prefix });
      sourceIds.push(recordId);
      const { data: candidates, error: candidateError } = await db.from("source_image_candidates").insert([1, 2].map((index) => ({
        source_record_id: recordId,
        image_url: `https://upload.wikimedia.org/${prefix}-${entity}-${index}.png`,
        provider: "wikimedia_commons",
        stable_identifier: `File:${prefix}-${entity}-${index}.png`,
        source_url: `https://commons.wikimedia.org/wiki/File:${prefix}-${entity}-${index}.png`,
        license_short_name: "CC0",
        license_url: "https://creativecommons.org/publicdomain/zero/1.0/",
        author: "Synthetic fixture",
        credit: "Synthetic fixture",
        usage_terms: "Synthetic fixture only",
        rights_status: "needs_review",
        review_status: "unreviewed",
        is_active: true,
      }))).select("id");
      assertResult(candidateError, `${entity} Candidate insert failed`);
      const candidateIds = candidates.map((candidate) => candidate.id);
      const reviewed = await rpc(db, "admin_review_image_candidates", {
        p_entity: entity,
        p_candidate_ids: candidateIds,
        p_rights_status: "approved",
        p_actor_id: ACTOR_ID,
        p_policy_version: POLICY_VERSION,
        p_evidence: {
          fixture: true,
          ownerId: ownerIds[entity],
          exactScope: candidateIds,
          reason: "explicit_scoped_bulk_review",
          assessmentClass: "A",
          evidenceFingerprints: Object.fromEntries(candidateIds.map((id) => [id, `synthetic-${id}`])),
        },
      });
      if (reviewed.reviewed !== 2) throw new Error(`${entity} scoped Rights review count mismatch`);

      const assetIds = [];
      for (const [offset, candidateId] of candidateIds.entries()) {
        const storagePath = `${prefix}/${entity}-${offset + 1}.png`;
        const { error: uploadError } = await db.storage.from(BUCKET).upload(storagePath, PNG, { contentType: "image/png", upsert: false });
        assertResult(uploadError, `${entity} Storage upload failed`);
        storagePaths.push(storagePath);
        const transition = await rpc(db, "admin_register_media_asset", {
          p_entity: entity,
          p_owner_id: ownerIds[entity],
          p_asset: { kind: "image", storage_path: storagePath, original_filename: `${entity}-${offset + 1}.png`, source_type: "wikimedia", source_url: `https://commons.wikimedia.org/wiki/File:${prefix}-${entity}-${offset + 1}.png`, credit: "Synthetic fixture", rights_status: "approved" },
          p_candidate_id: candidateId,
          p_make_primary: offset === 0,
          p_replace_primary: false,
          p_actor_id: ACTOR_ID,
          p_policy_version: POLICY_VERSION,
        });
        assetIds.push(transition.id);
      }

      const duplicate = await rpc(db, "admin_register_media_asset", {
        p_entity: entity, p_owner_id: ownerIds[entity],
        p_asset: { kind: "image", storage_path: `${prefix}/must-not-exist-${entity}.png`, source_type: "wikimedia", source_url: `https://commons.wikimedia.org/wiki/File:${prefix}-${entity}-2.png`, rights_status: "approved" },
        p_candidate_id: candidateIds[1], p_make_primary: false, p_replace_primary: false,
        p_actor_id: ACTOR_ID, p_policy_version: POLICY_VERSION,
      });
      if (duplicate.inserted !== false || duplicate.id !== assetIds[1]) throw new Error(`${entity} duplicate prevention failed`);

      await rpc(db, "admin_review_media_rights", { p_entity: entity, p_owner_id: ownerIds[entity], p_media_asset_id: assetIds[1], p_rights_status: "needs_review", p_actor_id: ACTOR_ID, p_policy_version: POLICY_VERSION, p_reason: "rollback_probe" });
      const failedPrimary = await db.rpc("admin_set_media_primary", { p_entity: entity, p_owner_id: ownerIds[entity], p_media_asset_id: assetIds[1], p_candidate_id: null, p_actor_id: ACTOR_ID, p_policy_version: POLICY_VERSION });
      if (!failedPrimary.error) throw new Error(`${entity} invalid Primary transition unexpectedly succeeded`);
      const { data: preservedPrimary } = await db.from("media_assets").select("id").eq(ownerKey, ownerIds[entity]).eq("is_primary", true).single();
      if (preservedPrimary?.id !== assetIds[0]) throw new Error(`${entity} existing Human Primary was not preserved`);
      await rpc(db, "admin_review_media_rights", { p_entity: entity, p_owner_id: ownerIds[entity], p_media_asset_id: assetIds[1], p_rights_status: "approved", p_actor_id: ACTOR_ID, p_policy_version: POLICY_VERSION, p_reason: "explicit_canary_review" });

      await Promise.all(assetIds.map((assetId) => rpc(db, "admin_set_media_primary", { p_entity: entity, p_owner_id: ownerIds[entity], p_media_asset_id: assetId, p_candidate_id: null, p_actor_id: ACTOR_ID, p_policy_version: POLICY_VERSION })));
      const { data: primaryRows, error: primaryError } = await db.from("media_assets").select("id").eq(ownerKey, ownerIds[entity]).eq("is_primary", true);
      assertResult(primaryError, `${entity} Primary verification failed`);
      if (primaryRows.length !== 1) throw new Error(`${entity} concurrent Primary invariant failed`);
      await rpc(db, "admin_set_media_primary", { p_entity: entity, p_owner_id: ownerIds[entity], p_media_asset_id: assetIds[1], p_candidate_id: null, p_actor_id: ACTOR_ID, p_policy_version: POLICY_VERSION });

      const { error: publishError } = await db.from(entity).update({ publication_status: "published" }).eq("id", ownerIds[entity]);
      assertResult(publishError, `${entity} image-independent publish failed`);
      await rpc(db, "admin_review_media_rights", { p_entity: entity, p_owner_id: ownerIds[entity], p_media_asset_id: assetIds[1], p_rights_status: "needs_review", p_actor_id: ACTOR_ID, p_policy_version: POLICY_VERSION, p_reason: "source_withdrawal_canary" });
      const { data: published } = await db.from(entity).select("publication_status").eq("id", ownerIds[entity]).single();
      if (published?.publication_status !== "published") throw new Error(`${entity} Master Publication was coupled to Rights revocation`);
      const { error: unpublishError } = await db.from(entity).update({ publication_status: "draft" }).eq("id", ownerIds[entity]);
      assertResult(unpublishError, `${entity} unpublish failed`);

      const failurePath = `${prefix}/${entity}-compensation.png`;
      const { error: failureUploadError } = await db.storage.from(BUCKET).upload(failurePath, PNG, { contentType: "image/png", upsert: false });
      assertResult(failureUploadError, `${entity} compensation upload failed`);
      const failedRegistration = await db.rpc("admin_register_media_asset", {
        p_entity: entity, p_owner_id: ownerIds[entity], p_asset: { kind: "image", storage_path: failurePath, source_type: "other", source_url: `https://example.invalid/${prefix}`, rights_status: "needs_review" },
        p_candidate_id: null, p_make_primary: true, p_replace_primary: true, p_actor_id: ACTOR_ID, p_policy_version: POLICY_VERSION,
      });
      if (!failedRegistration.error) throw new Error(`${entity} invalid registration unexpectedly succeeded`);
      const { error: compensationError } = await db.storage.from(BUCKET).remove([failurePath]);
      assertResult(compensationError, `${entity} Storage compensation failed`);

      const [{ data: finalCandidates }, { data: finalMedia }, { count: auditCount }] = await Promise.all([
        db.from("source_image_candidates").select("id,review_status,is_active,rights_status").in("id", candidateIds),
        db.from("media_assets").select("id,is_primary,rights_status").eq(ownerKey, ownerIds[entity]),
        db.from("media_management_events").select("id", { count: "exact", head: true }).eq(ownerKey, ownerIds[entity]),
      ]);
      if (finalCandidates.length !== 2 || finalCandidates.some((candidate) => candidate.review_status === "rejected" || !candidate.is_active)) throw new Error(`${entity} sibling Candidate preservation failed`);
      if (finalMedia.length !== 2 || finalMedia.filter((asset) => asset.is_primary).length !== 1) throw new Error(`${entity} Media invariant failed`);
      if (!auditCount || auditCount < 8) throw new Error(`${entity} audit history is incomplete`);
      summary.entities[entity] = { candidates: finalCandidates.length, media: finalMedia.length, primary: finalMedia.filter((asset) => asset.is_primary).length, auditEvents: auditCount, publicationAfterUnpublish: "draft", rightsRevocationPreservedMasterPublication: true, duplicatePrevented: true, storageCompensated: true };
    }
  } finally {
    if (storagePaths.length) {
      const { error } = await db.storage.from(BUCKET).remove(storagePaths);
      assertResult(error, "Fixture Storage cleanup failed");
    }
    if (sourceIds.length) {
      const { error } = await db.from("source_records").delete().in("id", sourceIds);
      assertResult(error, "Fixture Source cleanup failed");
    }
    if (ownerIds.works) {
      const relations = await Promise.all([
        db.from("work_artists").delete().eq("work_id", ownerIds.works),
        db.from("collection_holdings").delete().eq("work_id", ownerIds.works),
      ]);
      for (const result of relations) assertResult(result.error, "Fixture Work relation cleanup failed");
      const { error } = await db.from("works").delete().eq("id", ownerIds.works);
      assertResult(error, "Fixture Work cleanup failed");
    }
    if (ownerIds.artists) {
      const { error } = await db.from("artists").delete().eq("id", ownerIds.artists);
      assertResult(error, "Fixture Artist cleanup failed");
    }
    if (ownerIds.venues) {
      const { error } = await db.from("venues").delete().eq("id", ownerIds.venues);
      assertResult(error, "Fixture Venue cleanup failed");
    }
    const { error: sourceCleanupError } = await db.from("data_sources").delete().eq("id", sourceId);
    assertResult(sourceCleanupError, "Fixture Data Source cleanup failed");
  }
  for (const table of ["venues", "artists", "works", "media_assets", "source_image_candidates"]) {
    const { count, error } = await db.from(table).select("id", { count: "exact", head: true });
    assertResult(error, `${table} cleanup verification failed`);
    if ((count || 0) !== before[table]) throw new Error(`${table} existing-data preservation failed`);
  }
  summary.cleanup = true;
  summary.existingDataPreserved = true;
  return summary;
}

async function main() {
  const target = process.argv.includes("--stg") ? "stg" : process.argv.includes("--local") ? "local" : null;
  if (!target) throw new Error("Explicit --local or --stg is required");
  const url = exactTarget(target, process.env.NEXT_PUBLIC_SUPABASE_URL || "", target === "stg" ? process.env.MUUZEE_STG_PROJECT_REF : undefined);
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required");
  const db = createClient(url.toString(), key, { auth: { persistSession: false, autoRefreshToken: false } });
  const result = await runImageManagementSafetyCanary({ db, target });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

function safeFailureStage(error) {
  const message = error instanceof Error ? error.message : "";
  if (/baseline|target mismatch|Explicit --|required/.test(message)) return "TARGET_OR_BASELINE";
  if (/data_sources fixture insert/.test(message)) {
    if (/fetch failed|network|ECONN|ENOTFOUND|timeout/i.test(message)) return "FIXTURE_DATA_SOURCE_NETWORK";
    if (/Invalid API key|JWT|authentication|unauthorized/i.test(message)) return "FIXTURE_DATA_SOURCE_AUTH";
    if (/permission denied|row-level security/i.test(message)) return "FIXTURE_DATA_SOURCE_PERMISSION";
    if (/Could not find|schema cache|column .* does not exist|relation .* does not exist/i.test(message)) return "FIXTURE_DATA_SOURCE_SCHEMA_CACHE";
    if (/duplicate key|unique constraint/i.test(message)) return "FIXTURE_DATA_SOURCE_UNIQUE";
    if (/not-null constraint|null value/i.test(message)) return "FIXTURE_DATA_SOURCE_NOT_NULL";
    if (/check constraint|violates check/i.test(message)) return "FIXTURE_DATA_SOURCE_CHECK";
    if (/PGRST204/.test(message)) return "FIXTURE_DATA_SOURCE_SCHEMA_CACHE";
    if (/23505/.test(message)) return "FIXTURE_DATA_SOURCE_UNIQUE";
    if (/23514/.test(message)) return "FIXTURE_DATA_SOURCE_CHECK";
    if (/23502/.test(message)) return "FIXTURE_DATA_SOURCE_NOT_NULL";
    if (/42501/.test(message)) return "FIXTURE_DATA_SOURCE_PERMISSION";
    return "FIXTURE_DATA_SOURCE";
  }
  if (/venues fixture insert/.test(message)) return "FIXTURE_VENUE";
  if (/artists fixture insert/.test(message)) return "FIXTURE_ARTIST";
  if (/works fixture insert/.test(message)) return "FIXTURE_WORK";
  if (/source_records fixture insert/.test(message)) return "FIXTURE_SOURCE_RECORD";
  if (/Candidate insert/.test(message)) return "FIXTURE_CANDIDATE";
  if (/Synthetic .* relation/.test(message)) return "FIXTURE_RELATION";
  if (/Rights review|admin_review_image_candidates/.test(message)) return "RIGHTS_REVIEW";
  if (/Storage upload|compensation upload/.test(message)) return "STORAGE_UPLOAD";
  if (/admin_register_media_asset|duplicate prevention|invalid registration/.test(message)) return "MEDIA_REGISTRATION";
  if (/Primary|admin_set_media_primary/.test(message)) return "PRIMARY_TRANSITION";
  if (/publish|unpublish|Publication/.test(message)) return "PUBLICATION_TRANSITION";
  if (/cleanup/.test(message)) return "FIXTURE_CLEANUP";
  if (/existing-data preservation/.test(message)) return "BASELINE_PRESERVATION";
  if (/audit history|Media invariant|sibling Candidate/.test(message)) return "POSTCONDITION";
  return "UNKNOWN";
}

if (!process.env.VITEST) {
  try {
    await main();
  } catch (error) {
    const providerCode = error && typeof error === "object" && typeof error.providerCode === "string"
      ? error.providerCode
      : "UNCLASSIFIED";
    process.stderr.write(`Image management canary failed [${safeFailureStage(error)}] [PROVIDER_CODE:${providerCode}]. Provider output was suppressed.\n`);
    process.exitCode = 1;
  }
}
