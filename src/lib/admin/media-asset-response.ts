import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { MediaAssetRow } from "./types";

function durationMs(startedAt: number) {
  return Math.round((performance.now() - startedAt) * 100) / 100;
}

export async function signedMediaAssetWithTimings(db: SupabaseClient, assetId: string) {
  const lookupStartedAt = performance.now();
  const { data: asset, error } = await db.from("media_assets").select("*").eq("id", assetId).single();
  if (error || !asset) throw error || new Error("登録画像を読み込めませんでした。");
  const assetLookupMs = durationMs(lookupStartedAt);
  const signedUrlStartedAt = performance.now();
  const { data: signed } = await db.storage.from("exhibition-images").createSignedUrl(asset.storage_path, 3600);
  return {
    asset: { ...asset, signedUrl: signed?.signedUrl || null } as MediaAssetRow,
    timings: {
      assetLookupMs,
      signedUrlMs: durationMs(signedUrlStartedAt),
    },
  };
}

export async function signedMediaAsset(db: SupabaseClient, assetId: string): Promise<MediaAssetRow> {
  return (await signedMediaAssetWithTimings(db, assetId)).asset;
}
