import type { SupabaseClient } from "@supabase/supabase-js";
import { signedMediaAsset } from "./media-asset-response";
import type { ImageOwnerEntity } from "./master-primary-image";

export const IMAGE_MANAGEMENT_POLICY_VERSION = "2026-12-07.1";

export async function setRegisteredMediaPrimary(
  db: SupabaseClient,
  entity: ImageOwnerEntity,
  ownerId: string,
  mediaAssetId: string,
  actorId: string,
) {
  const { data, error } = await db.rpc("admin_set_media_primary", {
    p_entity: entity,
    p_owner_id: ownerId,
    p_media_asset_id: mediaAssetId,
    p_candidate_id: null,
    p_actor_id: actorId,
    p_policy_version: IMAGE_MANAGEMENT_POLICY_VERSION,
  });
  if (error) throw error;
  return signedMediaAsset(db, String(data));
}

export async function reviewRegisteredMediaRights(
  db: SupabaseClient,
  entity: ImageOwnerEntity,
  ownerId: string,
  mediaAssetId: string,
  status: "approved" | "needs_review" | "rejected",
  actorId: string,
  reason: string,
) {
  const { data, error } = await db.rpc("admin_review_media_rights", {
    p_entity: entity,
    p_owner_id: ownerId,
    p_media_asset_id: mediaAssetId,
    p_rights_status: status,
    p_actor_id: actorId,
    p_policy_version: IMAGE_MANAGEMENT_POLICY_VERSION,
    p_reason: reason,
  });
  if (error) throw error;
  return signedMediaAsset(db, String(data));
}

export async function reviewCandidateRights(
  db: SupabaseClient,
  entity: ImageOwnerEntity,
  candidateIds: string[],
  status: "approved" | "needs_review" | "rejected",
  actorId: string,
  evidence: Record<string, unknown>,
  policyVersion = IMAGE_MANAGEMENT_POLICY_VERSION,
) {
  const { data, error } = await db.rpc("admin_review_image_candidates", {
    p_entity: entity,
    p_candidate_ids: candidateIds,
    p_rights_status: status,
    p_actor_id: actorId,
    p_policy_version: policyVersion,
    p_evidence: evidence,
  });
  if (error) throw error;
  return data as { reviewed: number; candidateIds: string[] };
}
