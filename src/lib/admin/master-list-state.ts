export function mergeUniqueRows<T extends { id: string }>(current: T[], incoming: T[]) {
  const known = new Set(current.map((row) => row.id));
  return [...current, ...incoming.filter((row) => !known.has(row.id))];
}

export function replaceRowInPlace<T extends { id: string }>(current: T[], incoming: T) {
  return current.map((row) => row.id === incoming.id ? incoming : row);
}

function textIncludes(value: unknown, query: string): boolean {
  if (Array.isArray(value)) return value.some((entry) => textIncludes(entry, query));
  return typeof value === "string" && value.toLocaleLowerCase().includes(query);
}

function relationNames(value: unknown, relation: "artists" | "venues") {
  return ((value || []) as Array<Record<string, unknown>>).flatMap((item) => {
    const linked = item[relation];
    const record = Array.isArray(linked) ? linked[0] : linked;
    return record && typeof record === "object" ? [String((record as Record<string, unknown>).name || "")] : [];
  });
}

export function masterRowMatchesQuery(entity: "venues" | "artists" | "works", row: Record<string, unknown>, queryString: string) {
  const params = new URLSearchParams(queryString);
  if (!publicationMatches(String(row.publication_status || "draft"), normalizePublicationStatus(params.get("status")))) return false;

  const query = params.get("q")?.trim().toLocaleLowerCase();
  if (query) {
    const values = entity === "venues"
      ? [row.name, row.name_en, row.address, row.city, row.aliases]
      : entity === "artists"
        ? [row.name, row.name_en, row.name_native, row.name_kana, row.aliases]
        : [row.title, row.title_ja, row.title_en, row.title_original, ...relationNames(row.work_artists, "artists")];
    if (!values.some((value) => textIncludes(value, query))) return false;
  }

  const assets = (row.media_assets || []) as Array<Record<string, unknown>>;
  const hasPrimary = assets.some((asset) => asset.is_primary === true);
  if (params.get("image") === "present" && !hasPrimary) return false;
  if (params.get("image") === "missing" && hasPrimary) return false;

  if (entity === "venues") {
    const types = splitListValue(params.get("type"));
    if (types.length && !types.includes(String(row.venue_type || ""))) return false;
    const hasCoordinates = row.latitude != null && row.longitude != null;
    if (params.get("coordinates") === "present" && !hasCoordinates) return false;
    if (params.get("coordinates") === "missing" && hasCoordinates) return false;
  }

  if (entity === "works") {
    const hasArtist = Array.isArray(row.work_artists) && row.work_artists.length > 0;
    const hasHolding = Array.isArray(row.collection_holdings) && row.collection_holdings.length > 0;
    if (params.get("artistRelation") === "present" && !hasArtist) return false;
    if (params.get("artistRelation") === "missing" && hasArtist) return false;
    if (params.get("holdingRelation") === "present" && !hasHolding) return false;
    if (params.get("holdingRelation") === "missing" && hasHolding) return false;
    const presentation = params.get("presentation");
    if (presentation) {
      const rows = (row.work_presentations || []) as Array<Record<string, unknown>>;
      const matches = rows.some((item) => presentation === "permanent"
        ? item.presentation_type === "permanent"
        : item.status === "currently_displayed");
      if (!matches) return false;
    }
  }

  return true;
}

export function hasCompatibilityListFilter(queryString: string) {
  const params = new URLSearchParams(queryString);
  return ["active", "source", "match", "completeness", "tier", "nationality"].some((key) => params.has(key));
}

export function selectedQuery(current: string, selectedId: string | null) {
  const params = new URLSearchParams(current);
  if (selectedId) params.set("selected", selectedId);
  else {
    params.delete("selected");
    params.delete("panel");
    params.delete("candidate");
    params.delete("run");
    params.delete("targetUrl");
    params.delete("venueEdit");
    params.delete("artistEdit");
    params.delete("exhibitionEdit");
  }
  return params.toString();
}

export function legacyDetailDestination(basePath: string, id: string, returnTo?: string) {
  const destination = returnTo?.startsWith(basePath) ? new URL(returnTo, "http://admin.local") : new URL(basePath, "http://admin.local");
  destination.searchParams.set("selected", id);
  return `${destination.pathname}?${destination.searchParams}`;
}

export type DetailPanel = "image" | "wikidata-fields" | "official-fields" | "coordinates";

export function detailPanelQuery(current: string, panel: DetailPanel | null, options: { candidateId?: string | null; runId?: string | null; targetUrl?: string | null } = {}) {
  const params = new URLSearchParams(current);
  if (panel) {
    params.set("panel", panel);
    if (options.candidateId) params.set("candidate", options.candidateId);
    else params.delete("candidate");
    if (options.runId) params.set("run", options.runId);
    else params.delete("run");
    if (options.targetUrl) params.set("targetUrl", options.targetUrl);
    else params.delete("targetUrl");
  } else {
    params.delete("panel");
    params.delete("candidate");
    params.delete("run");
    params.delete("targetUrl");
  }
  return params.toString();
}

export function pageQuery(current: string, page: number, pageSize = 50) {
  const params = new URLSearchParams(current);
  params.delete("selected");
  params.delete("panel");
  params.delete("candidate");
  params.delete("run");
  params.delete("targetUrl");
  params.delete("venueEdit");
  params.delete("artistEdit");
  params.delete("exhibitionEdit");
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  return params.toString();
}

export type PublicationListStatus = "published" | "unpublished" | "archived";
export type AdminListEntity = "venues" | "artists" | "works" | "exhibitions";
export type WorkListView = "adopted" | "candidates";
export type AdminMasterDetailOpenRequest = { entity: AdminListEntity; id: string };
export const ADMIN_MASTER_DETAIL_OPEN_EVENT = "muuzee:admin-master-detail-open";
export const EXHIBITION_SCHEDULE_VALUES = ["current_upcoming", "past", "unknown", "all"] as const;
export type ExhibitionSchedule = typeof EXHIBITION_SCHEDULE_VALUES[number];

export function requestAdminMasterDetailOpen(request: AdminMasterDetailOpenRequest) {
  window.dispatchEvent(new CustomEvent(ADMIN_MASTER_DETAIL_OPEN_EVENT, { detail: request }));
}

const LIST_FILTER_KEYS = [
  "q",
  "type",
  "image",
  "imageIssue",
  "coordinates",
  "eligibility",
  "artistRelation",
  "holdingRelation",
  "presentation",
  "schedule",
  // Compatibility parameters removed from the visible filter UI.
  "active",
  "source",
  "match",
  "completeness",
  "tier",
  "nationality",
] as const;

function clearListNavigationState(params: URLSearchParams) {
  params.delete("page");
  params.delete("pageSize");
  params.delete("selected");
  params.delete("panel");
  params.delete("candidate");
  params.delete("run");
  params.delete("targetUrl");
  params.delete("venueEdit");
  params.delete("artistEdit");
  params.delete("exhibitionEdit");
}

export function normalizePublicationStatus(value?: string | null): PublicationListStatus {
  if (value === "published" || value === "archived") return value;
  return "unpublished";
}

export function normalizeExhibitionSchedule(value?: string | null): ExhibitionSchedule {
  return EXHIBITION_SCHEDULE_VALUES.find((schedule) => schedule === value) ?? "current_upcoming";
}

export function canonicalizeExhibitionScheduleQuery(current: string) {
  const params = new URLSearchParams(current);
  const schedule = normalizeExhibitionSchedule(params.get("schedule"));
  if (schedule === "current_upcoming") params.delete("schedule");
  else params.set("schedule", schedule);
  return params.toString();
}

export function publicationMatches(recordStatus: string | null | undefined, selected: PublicationListStatus) {
  if (selected === "published") return recordStatus === "published";
  if (selected === "archived") return recordStatus === "archived";
  return recordStatus !== "published" && recordStatus !== "archived";
}

export function applyBulkPublicationState<T extends { id: string; publication_status: string }>(
  rows: T[],
  selectedIds: string[],
  action: "publish" | "unpublish",
  activeStatus: PublicationListStatus,
) {
  const selected = new Set(selectedIds);
  const publicationStatus = action === "publish" ? "published" : "draft";
  return rows.flatMap((row) => {
    if (!selected.has(row.id)) return [row];
    const updated = { ...row, publication_status: publicationStatus };
    return publicationMatches(publicationStatus, activeStatus) ? [updated] : [];
  });
}

export function rebuildLoadedRows<T extends { id: string }>(pages: readonly (readonly T[])[]) {
  return pages.reduce<T[]>((rows, pageRows) => mergeUniqueRows(rows, [...pageRows]), []);
}

export function shouldActivateListRowFromKeyboard(key: string, isRowTarget: boolean) {
  return isRowTarget && (key === "Enter" || key === " ");
}

export function publicationTabQuery(current: string, status: PublicationListStatus) {
  const params = new URLSearchParams(current);
  clearListNavigationState(params);
  params.set("status", status);
  return params.toString();
}

export function workListViewQuery(current: string, view: WorkListView) {
  const params = new URLSearchParams(current);
  clearListNavigationState(params);
  if (view === "candidates") params.set("view", view);
  else params.delete("view");
  return params.toString();
}

export function splitListValue(value?: string | null) {
  return [...new Set((value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean))];
}

export function binaryListValue(present: boolean, missing: boolean) {
  if (present === missing) return undefined;
  return present ? "present" : "missing";
}

export type ListFilterValues = {
  q?: string;
  type?: string[];
  image?: string;
  imageIssue?: string;
  coordinates?: string;
  artistRelation?: string;
  holdingRelation?: string;
  presentation?: string;
  schedule?: ExhibitionSchedule;
  eligibility?: string;
};

export function listFilterQuery(current: string, entity: AdminListEntity, values: ListFilterValues = {}) {
  const params = new URLSearchParams(current);
  clearListNavigationState(params);
  for (const key of LIST_FILTER_KEYS) params.delete(key);
  params.set("status", normalizePublicationStatus(params.get("status")));

  const setValue = (key: string, value?: string) => {
    const normalized = value?.trim();
    if (normalized) params.set(key, normalized);
  };

  setValue("q", values.q);
  setValue("image", values.image);
  setValue("imageIssue", values.imageIssue);
  if (entity === "venues") {
    if (values.type?.length) params.set("type", [...new Set(values.type)].join(","));
    setValue("coordinates", values.coordinates);
    setValue("eligibility", values.eligibility && values.eligibility !== "keep" ? values.eligibility : undefined);
  }
  if (entity === "works") {
    setValue("artistRelation", values.artistRelation);
    setValue("holdingRelation", values.holdingRelation);
    setValue("presentation", values.presentation);
  }
  if (entity === "exhibitions") {
    const schedule = normalizeExhibitionSchedule(values.schedule);
    if (schedule !== "current_upcoming") params.set("schedule", schedule);
  }
  return params.toString();
}
