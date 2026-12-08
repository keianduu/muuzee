import { randomUUID } from "node:crypto";
import { assertCandidateImageUrl, downloadCandidateImage } from "./candidate-image";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { MASTER_CONFIGS, type MasterEntity } from "./master-config";
import { candidateRightsDecision, canRegisterPrimaryCandidate, chooseAutoPrimaryCandidate, isPrimaryCandidateUsable, mediaAssetMetadataFromCandidate } from "./primary-image-policy";
import type { SupabaseClient } from "@supabase/supabase-js";
import { IMAGE_MANAGEMENT_POLICY_VERSION, reviewCandidateRights } from "./image-management-transition";
import { compensateUncertainMediaUpload } from "./media-storage-compensation";

export const IMAGE_OWNER_CONFIGS = {
  venues: { ownerKey: "venue_id" },
  artists: { ownerKey: "artist_id" },
  works: { ownerKey: "work_id" },
  exhibitions: { ownerKey: "exhibition_id" },
} as const;

export type ImageOwnerEntity = keyof typeof IMAGE_OWNER_CONFIGS;

export type CandidateRegistrationTimings = {
  candidateLookupMs: number;
  rightsApprovalMs: number;
  existingMediaLookupMs: number;
  externalDownloadMs: number;
  storageUploadMs: number;
  mediaPrimaryTransactionMs: number;
  totalMs: number;
};

function durationMs(startedAt: number) {
  return Math.round((performance.now() - startedAt) * 100) / 100;
}

export function isImageOwnerEntity(value: string): value is ImageOwnerEntity {
  return Object.prototype.hasOwnProperty.call(IMAGE_OWNER_CONFIGS, value);
}

async function loadOwnedCandidate(entity: ImageOwnerEntity, masterId: string, candidateId: string, db: SupabaseClient) {
  const owner = IMAGE_OWNER_CONFIGS[entity].ownerKey;
  const { data: sources, error: sourceError } = await db.from("source_records").select("id").eq(owner, masterId); if (sourceError) throw sourceError;
  const sourceIds = (sources || []).map((row) => row.id); if (!sourceIds.length) throw new Error("画像Candidateが見つかりません。");
  const { data: candidate, error: candidateError } = await db.from("source_image_candidates").select("*").eq("id", candidateId).in("source_record_id", sourceIds).single();
  if (candidateError || !candidate) throw candidateError || new Error("画像Candidateが見つかりません。");
  return { owner, sourceIds, candidate };
}

export async function registerMasterCandidateMedia(
  entity: ImageOwnerEntity,
  masterId: string,
  candidateId: string,
  options: { makePrimary?: boolean; replaceExistingPrimary?: boolean; approveRights?: boolean; actorId?: string | null } = {},
  db: SupabaseClient = createSupabaseAdminClient(),
) {
  const totalStartedAt = performance.now();
  const timings: CandidateRegistrationTimings = {
    candidateLookupMs: 0,
    rightsApprovalMs: 0,
    existingMediaLookupMs: 0,
    externalDownloadMs: 0,
    storageUploadMs: 0,
    mediaPrimaryTransactionMs: 0,
    totalMs: 0,
  };
  const candidateLookupStartedAt = performance.now();
  const { owner, candidate } = await loadOwnedCandidate(entity, masterId, candidateId, db);
  timings.candidateLookupMs = durationMs(candidateLookupStartedAt);
  if (candidateRightsDecision(candidate) === "review_required" && options.approveRights) {
    if (!options.actorId) throw new Error("Rights承認者を確認できません。");
    const rightsApprovalStartedAt = performance.now();
    await reviewCandidateRights(db, entity, [candidateId], "approved", options.actorId, {
      reason: "explicit_single_candidate_review",
    });
    timings.rightsApprovalMs = durationMs(rightsApprovalStartedAt);
    candidate.rights_status = "approved";
  }
  if (!canRegisterPrimaryCandidate(candidate, options.approveRights)) {
    if (candidateRightsDecision(candidate) === "review_required") throw new Error("利用条件の確認と明示的な承認が必要です。");
    throw new Error("利用できない候補です。");
  }
  const sourceUrl = candidate.source_url || candidate.image_url;
  const existingMediaLookupStartedAt = performance.now();
  const { data: existing } = await db.from("media_assets").select("id").eq(owner, masterId).eq("source_url", sourceUrl).maybeSingle();
  timings.existingMediaLookupMs = durationMs(existingMediaLookupStartedAt);
  if (existing?.id) {
    if (options.makePrimary) {
      const mediaPrimaryStartedAt = performance.now();
      const { error } = await db.rpc("admin_set_media_primary", {
        p_entity: entity,
        p_owner_id: masterId,
        p_media_asset_id: existing.id,
        p_candidate_id: candidateId,
        p_actor_id: options.actorId || null,
        p_policy_version: IMAGE_MANAGEMENT_POLICY_VERSION,
      });
      if (error) throw error;
      timings.mediaPrimaryTransactionMs = durationMs(mediaPrimaryStartedAt);
    }
    timings.totalMs = durationMs(totalStartedAt);
    return { changed: Boolean(options.makePrimary), reason: options.makePrimary ? "primary_set" as const : "already_registered" as const, assetId: existing.id as string, inserted: false, timings };
  }

  const url = assertCandidateImageUrl(candidate.image_url, candidate.provider);
  const externalDownloadStartedAt = performance.now();
  const { bytes, contentType, extension } = await downloadCandidateImage(url);
  timings.externalDownloadMs = durationMs(externalDownloadStartedAt);
  const storagePath = `${entity}/${masterId}/${randomUUID()}.${extension}`;
  const storageUploadStartedAt = performance.now();
  const { error: uploadError } = await db.storage.from("exhibition-images").upload(storagePath, bytes, { contentType });
  if (uploadError) throw uploadError;
  timings.storageUploadMs = durationMs(storageUploadStartedAt);
  try {
    const mediaPrimaryStartedAt = performance.now();
    const { data, error } = await db.rpc("admin_register_media_asset", {
      p_entity: entity,
      p_owner_id: masterId,
      p_asset: {
        kind: "image",
        storage_path: storagePath,
        original_filename: candidate.stable_identifier || `candidate-${candidate.id}.${extension}`,
        ...mediaAssetMetadataFromCandidate(candidate),
        valid_until: candidate.valid_until || null,
      },
      p_candidate_id: candidateId,
      p_make_primary: Boolean(options.makePrimary),
      p_replace_primary: Boolean(options.replaceExistingPrimary),
      p_actor_id: options.actorId || null,
      p_policy_version: IMAGE_MANAGEMENT_POLICY_VERSION,
    });
    if (error) throw error;
    timings.mediaPrimaryTransactionMs = durationMs(mediaPrimaryStartedAt);
    const result = data as { id?: string; inserted?: boolean; primaryChanged?: boolean };
    if (!result?.id) throw new Error("候補画像を保存できませんでした。");
    if (result.inserted === false) await db.storage.from("exhibition-images").remove([storagePath]);
    timings.totalMs = durationMs(totalStartedAt);
    return { changed: true, reason: result.primaryChanged ? "primary_set" as const : "media_registered" as const, assetId: result.id, inserted: result.inserted !== false, timings };
  } catch (error) {
    await compensateUncertainMediaUpload(db, { ownerKey: owner, ownerId: masterId, storagePath });
    throw error;
  }
}

export async function setMasterPrimaryFromCandidate(entity: ImageOwnerEntity, masterId: string, candidateId: string, options: { replaceExisting?: boolean; approveRights?: boolean; actorId?: string | null } = {}, db: SupabaseClient = createSupabaseAdminClient()) {
  const owner = IMAGE_OWNER_CONFIGS[entity].ownerKey;
  const { data: current, error: currentError } = await db.from("media_assets").select("id").eq(owner, masterId).eq("is_primary", true).maybeSingle();
  if (currentError) throw currentError;
  if (current && !options.replaceExisting) return { changed: false, reason: "primary_exists" as const };
  return registerMasterCandidateMedia(entity, masterId, candidateId, {
    makePrimary: true,
    replaceExistingPrimary: Boolean(options.replaceExisting),
    approveRights: options.approveRights,
    actorId: options.actorId,
  }, db);
}

export async function autoSetPreferredMasterCandidatePrimary(entity: ImageOwnerEntity, masterId: string, db: SupabaseClient = createSupabaseAdminClient()) {
  const owner = IMAGE_OWNER_CONFIGS[entity].ownerKey;
  const [{ data: primary }, { data: sources }] = await Promise.all([db.from("media_assets").select("id").eq(owner, masterId).eq("is_primary", true).limit(1), db.from("source_records").select("id").eq(owner, masterId)]);
  if (primary?.length) return { changed: false, reason: "primary_exists" as const };
  const ids = (sources || []).map((row) => row.id); if (!ids.length) return { changed: false, reason: "no_candidates" as const };
  const { data, error } = await db.from("source_image_candidates").select("id,discovery_source,is_active,review_status,rights_status").in("source_record_id", ids).order("first_seen_at", { ascending: true }).order("id", { ascending: true });
  if (error) throw error;
  const decision = chooseAutoPrimaryCandidate({ primaryCount: 0, candidates: data || [] });
  return decision.candidateId
    ? setMasterPrimaryFromCandidate(entity, masterId, decision.candidateId, {}, db)
    : { changed: false, reason: decision.reason };
}

// Compatibility alias for existing callers of the shared exact-one-candidate policy.
export const autoSetSingleMasterCandidatePrimary = autoSetPreferredMasterCandidatePrimary;

export function shouldAutoSetMasterPrimary(input: { primaryCount: number; activeCandidateCount: number }) {
  return input.primaryCount === 0 && input.activeCandidateCount === 1;
}

export function isMasterCandidateUsable(candidate: { is_active?: boolean; review_status?: string | null; rights_status?: string | null }) {
  return isPrimaryCandidateUsable({ id: "candidate", ...candidate });
}

export async function masterAutoPrimaryMaintenance(entity: MasterEntity, options: { apply?: boolean; tiers?: string[]; limit?: number } = {}) {
  const db = createSupabaseAdminClient();
  const config = MASTER_CONFIGS[entity];
  const relation = `source_records!source_records_${config.ownerKey}_fkey(id,source_image_candidates(id,discovery_source,is_active,review_status,rights_status))`;
  let query = db.from(entity).select(`id,${config.titleKey},effective_priority_tier,media_assets(id,is_primary),${relation}`).order("effective_priority_tier").order(config.titleKey);
  if (options.tiers?.length) query = query.in("effective_priority_tier", options.tiers);
  if (entity === "venues") query = query.is("merged_into_venue_id", null);
  const { data, error } = await query;
  if (error) throw error;

  const evaluated = (data || []).map((row) => {
    const record = row as unknown as Record<string, unknown>;
    const sources = (record.source_records || []) as Array<{ source_image_candidates?: Array<Record<string, unknown>> }>;
    const candidates = sources.flatMap((source) => source.source_image_candidates || []) as Array<{ id: string; discovery_source?: string | null; is_active?: boolean | null; review_status?: string | null; rights_status?: string | null }>;
    const primaryCount = ((record.media_assets || []) as Array<{ is_primary?: boolean }>).filter((asset) => asset.is_primary).length;
    return { id: String(record.id), decision: chooseAutoPrimaryCandidate({ primaryCount, candidates }) };
  });
  const eligible = evaluated.filter((row) => row.decision.candidateId);
  const limit = Math.max(1, Math.min(5000, options.limit || eligible.length || 1));
  const selected = eligible.slice(0, limit);
  let applied = 0;
  const reasons = { single_candidate: 0 };
  const errors: Array<{ masterId: string; message: string }> = [];
  if (options.apply) {
    for (const row of selected) {
      try {
        const result = await setMasterPrimaryFromCandidate(entity, row.id, row.decision.candidateId!, {}, db);
        if (result.changed) {
          applied += 1;
          reasons.single_candidate += 1;
        }
      } catch (caught) {
        errors.push({ masterId: row.id, message: caught instanceof Error ? caught.message : "Auto primary failed" });
      }
    }
  }
  return {
    dryRun: !options.apply,
    targetCount: eligible.length,
    selectedCount: selected.length,
    p18TargetCount: 0,
    singleCandidateTargetCount: eligible.filter((row) => row.decision.reason === "single_candidate").length,
    applied,
    appliedByReason: reasons,
    errors,
  };
}
