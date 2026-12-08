import type { MediaAssetRow } from "./types";

export type AdminMediaEntity = "venues" | "artists" | "works" | "exhibitions";

export type AdminMediaMutation = {
  entity: AdminMediaEntity;
  ownerId: string;
  asset?: MediaAssetRow;
  removedAssetId?: string;
};

export type AdminMediaListUpdate = {
  entity: AdminMediaEntity;
  id: string;
  asset?: MediaAssetRow;
  preserveListOrder: true;
  invalidateCore: false;
  invalidateData: false;
};

export type LoadedMediaCache = {
  id: string;
  media_assets?: MediaAssetRow[];
};

export const ADMIN_MEDIA_UPDATED_EVENT = "muuzee:admin-media-updated";

export function shouldSetManualMediaPrimary(registeredCount: number | null) {
  return registeredCount === 0;
}

export function applyMediaAssetMutation(current: MediaAssetRow[], mutation: Pick<AdminMediaMutation, "asset" | "removedAssetId">) {
  if (mutation.removedAssetId) return current.filter((asset) => asset.id !== mutation.removedAssetId);
  if (!mutation.asset) return current;
  const next = current.filter((asset) => asset.id !== mutation.asset!.id).map((asset) => mutation.asset!.is_primary ? { ...asset, is_primary: false } : asset);
  return [mutation.asset, ...next].sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
}

export function applyMediaMutationToLoadedCache<T extends LoadedMediaCache>(
  current: T | undefined,
  entity: AdminMediaEntity,
  ownerId: string | undefined,
  mutation: AdminMediaMutation,
) {
  if (!current || !ownerId || current.id !== ownerId || mutation.entity !== entity || mutation.ownerId !== ownerId) return current;
  return {
    ...current,
    media_assets: applyMediaAssetMutation(current.media_assets || [], mutation),
  };
}

export function applyPrimaryMediaToListRows<T extends LoadedMediaCache & { signedImageUrl?: string | null }>(
  rows: T[],
  ownerId: string,
  asset: MediaAssetRow | undefined,
) {
  if (!asset?.is_primary) return rows;
  return rows.map((row) => row.id === ownerId ? {
    ...row,
    signedImageUrl: asset.signedUrl || row.signedImageUrl || null,
    media_assets: applyMediaAssetMutation(row.media_assets || [], { asset }),
  } : row);
}

export function dispatchAdminMediaMutation(mutation: AdminMediaMutation) {
  window.dispatchEvent(new CustomEvent(ADMIN_MEDIA_UPDATED_EVENT, { detail: mutation }));
}

export function dispatchAdminMediaListUpdate(entity: AdminMediaEntity, ownerId: string, asset?: MediaAssetRow) {
  if (entity === "exhibitions") {
    window.dispatchEvent(new CustomEvent("muuzee:exhibition-updated", { detail: { id: ownerId, asset } }));
    return;
  }
  const detail: AdminMediaListUpdate = {
    entity,
    id: ownerId,
    asset,
    preserveListOrder: true,
    invalidateCore: false,
    invalidateData: false,
  };
  window.dispatchEvent(new CustomEvent("muuzee:master-updated", { detail }));
}
