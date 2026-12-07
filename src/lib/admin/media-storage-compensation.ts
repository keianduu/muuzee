import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

export type MediaStorageCompensationResult =
  | "retained_registered"
  | "retained_state_unknown"
  | "retained_cleanup_failed"
  | "removed_unreferenced";

export async function compensateUncertainMediaUpload(
  db: SupabaseClient,
  input: { ownerKey: string; ownerId: string; storagePath: string },
): Promise<MediaStorageCompensationResult> {
  const { data, error } = await db
    .from("media_assets")
    .select("id")
    .eq("storage_path", input.storagePath)
    .eq(input.ownerKey, input.ownerId)
    .maybeSingle();
  if (error) return "retained_state_unknown";
  if (data?.id) return "retained_registered";
  const { error: cleanupError } = await db.storage.from("exhibition-images").remove([input.storagePath]);
  return cleanupError ? "retained_cleanup_failed" : "removed_unreferenced";
}
