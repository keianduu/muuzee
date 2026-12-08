export type AdminListImageCandidate = {
  is_active?: boolean | null;
  review_status?: string | null;
  rights_status?: string | null;
};

export type AdminListSourceRecord = {
  source_image_candidates?: AdminListImageCandidate[] | null;
};

export function isActiveImageCandidate(candidate: AdminListImageCandidate) {
  return candidate.is_active !== false
    && candidate.review_status !== "rejected";
}

export function imageCandidateCount(sourceRecords: AdminListSourceRecord[] | null | undefined) {
  return (sourceRecords || []).reduce((count, source) => count + (source.source_image_candidates || []).filter(isActiveImageCandidate).length, 0);
}

export function countRowsByOwner(rows: Array<Record<string, unknown>>, ownerKey: string) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const ownerId = row[ownerKey];
    if (typeof ownerId !== "string") continue;
    counts.set(ownerId, (counts.get(ownerId) || 0) + 1);
  }
  return counts;
}

export function countImageCandidatesByOwner(rows: Array<Record<string, unknown>>, ownerKey: string) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const ownerId = row[ownerKey];
    if (typeof ownerId !== "string") continue;
    const count = imageCandidateCount([row as AdminListSourceRecord]);
    counts.set(ownerId, (counts.get(ownerId) || 0) + count);
  }
  return counts;
}

export type AdminImageEditorEntity = "venues" | "artists" | "exhibitions";

const IMAGE_EDITOR_QUERY_KEYS: Record<AdminImageEditorEntity, string> = {
  venues: "venueEdit",
  artists: "artistEdit",
  exhibitions: "exhibitionEdit",
};

export function imageEditorQuery(current: string, entity: AdminImageEditorEntity, selectedId: string) {
  const params = new URLSearchParams(current);
  params.set("selected", selectedId);
  params.delete("panel");
  params.delete("candidate");
  for (const key of Object.values(IMAGE_EDITOR_QUERY_KEYS)) params.delete(key);
  params.set(IMAGE_EDITOR_QUERY_KEYS[entity], "image");
  return params.toString();
}

export function requestedImageEditor(current: URLSearchParams, entity: AdminImageEditorEntity) {
  return current.get(IMAGE_EDITOR_QUERY_KEYS[entity]) === "image";
}
