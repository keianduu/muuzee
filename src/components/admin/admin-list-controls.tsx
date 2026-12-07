"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  binaryListValue,
  canonicalizeExhibitionScheduleQuery,
  listFilterQuery,
  normalizeExhibitionSchedule,
  normalizePublicationStatus,
  publicationTabQuery,
  splitListValue,
  workListViewQuery,
  type AdminListEntity,
  type PublicationListStatus,
  type WorkListView,
} from "@/lib/admin/master-list-state";
import { AdminListDrawer, announceAdminListDrawer, restoreListDrawerFocus } from "./admin-list-drawer";

const PUBLICATION_TABS: Array<{ value: PublicationListStatus; label: string }> = [
  { value: "published", label: "公開" },
  { value: "unpublished", label: "非公開" },
  { value: "archived", label: "アーカイブ" },
];

const VENUE_TYPES = [
  ["museum", "美術館"],
  ["gallery", "ギャラリー"],
  ["art_space", "アートスペース"],
  ["commercial_space", "商業施設"],
  ["other", "その他"],
] as const;

const IMAGE_EXCEPTIONS = [
  ["", "指定なし"],
  ["no_image", "画像なし"],
  ["rights_needs_review", "Rights要確認"],
  ["multiple_candidates", "候補が複数"],
  ["primary_missing", "Primary未設定"],
  ["rights_expired_changed", "Rights失効・変更"],
  ["identity_mismatch", "Identity不一致"],
] as const;

function navigate(router: ReturnType<typeof useRouter>, pathname: string, query: string) {
  router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
}

function initialBinary(value?: string) {
  if (value === "present") return { present: true, missing: false };
  if (value === "missing") return { present: false, missing: true };
  return { present: true, missing: true };
}

function BinaryCheckboxes({ legend, value, onChange }: {
  legend: string;
  value: { present: boolean; missing: boolean };
  onChange: (next: { present: boolean; missing: boolean }) => void;
}) {
  return <fieldset className="admin-filter-group">
    <legend>{legend}</legend>
    <label className="admin-filter-check"><input type="checkbox" checked={value.present} onChange={(event) => onChange({ ...value, present: event.target.checked })}/>あり</label>
    <label className="admin-filter-check"><input type="checkbox" checked={value.missing} onChange={(event) => onChange({ ...value, missing: event.target.checked })}/>なし</label>
  </fieldset>;
}

export function AdminPublicationTabs({ entity, status, pendingStatus, onStatusChange }: {
  entity: AdminListEntity;
  status?: string;
  pendingStatus?: PublicationListStatus | null;
  onStatusChange?: (status: PublicationListStatus) => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selected = normalizePublicationStatus(status);
  const [navigationPendingStatus, setNavigationPendingStatus] = useState<PublicationListStatus | null>(null);
  const activePendingStatus = onStatusChange ? pendingStatus ?? null : navigationPendingStatus;
  const displayedStatus = activePendingStatus ?? selected;
  const currentQuery = entity === "exhibitions"
    ? canonicalizeExhibitionScheduleQuery(searchParams.toString())
    : searchParams.toString();

  useEffect(() => { setNavigationPendingStatus(null); }, [selected]);

  return <div className="admin-publication-tabs" role="tablist" aria-label="公開状態">
    {PUBLICATION_TABS.map((tab) => <button
      key={tab.value}
      type="button"
      role="tab"
      aria-selected={displayedStatus === tab.value}
      aria-busy={activePendingStatus === tab.value || undefined}
      className={`${displayedStatus === tab.value ? "is-active" : ""}${activePendingStatus === tab.value ? " is-pending" : ""}`.trim() || undefined}
      onClick={() => {
        if (displayedStatus === tab.value) return;
        if (onStatusChange) {
          onStatusChange(tab.value);
          return;
        }
        setNavigationPendingStatus(tab.value);
        navigate(router, pathname, publicationTabQuery(currentQuery, tab.value));
      }}
    >{tab.label}</button>)}
  </div>;
}

export function AdminWorkViewTabs({ view }: { view: WorkListView }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  return <div className="master-view-tabs" role="tablist" aria-label="Worksデータ区分">
    {([['adopted', '採用済み'], ['candidates', '作品候補']] as const).map(([value, label]) => <button
      type="button"
      role="tab"
      id={`works-${value}-tab`}
      aria-controls={`works-${value}-panel`}
      aria-selected={view === value}
      className={view === value ? "is-active" : undefined}
      key={value}
      onClick={() => navigate(router, pathname, workListViewQuery(searchParams.toString(), value))}
    >{label}</button>)}
  </div>;
}

export function AdminListControls({ entity, params, publicationStatus, publicationPendingStatus, onPublicationStatusChange }: {
  entity: AdminListEntity;
  params: Record<string, string>;
  publicationStatus?: PublicationListStatus;
  publicationPendingStatus?: PublicationListStatus | null;
  onPublicationStatusChange?: (status: PublicationListStatus) => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const qRef = useRef<HTMLInputElement>(null);
  const detailSelected = Boolean(searchParams.get("selected"));
  const searchParamsKey = searchParams.toString();

  const [keyword, setKeyword] = useState(params.q ?? "");
  const [venueTypes, setVenueTypes] = useState(() => splitListValue(params.type));
  const [image, setImage] = useState(() => initialBinary(params.image));
  const [imageIssue, setImageIssue] = useState(params.imageIssue ?? "");
  const [coordinates, setCoordinates] = useState(() => initialBinary(params.coordinates));
  const [artistRelation, setArtistRelation] = useState(() => initialBinary(params.artistRelation));
  const [holdingRelation, setHoldingRelation] = useState(() => initialBinary(params.holdingRelation));
  const [presentation, setPresentation] = useState(params.presentation ?? "");
  const [schedule, setSchedule] = useState(() => normalizeExhibitionSchedule(params.schedule));
  const [eligibility, setEligibility] = useState(params.eligibility || "keep");

  useEffect(() => {
    if (open) return;
    const current = new URLSearchParams(searchParamsKey);
    setKeyword(current.get("q") ?? "");
    setVenueTypes(splitListValue(current.get("type")));
    setImage(initialBinary(current.get("image") ?? undefined));
    setImageIssue(current.get("imageIssue") ?? "");
    setCoordinates(initialBinary(current.get("coordinates") ?? undefined));
    setArtistRelation(initialBinary(current.get("artistRelation") ?? undefined));
    setHoldingRelation(initialBinary(current.get("holdingRelation") ?? undefined));
    setPresentation(current.get("presentation") ?? "");
    setSchedule(normalizeExhibitionSchedule(current.get("schedule")));
    setEligibility(current.get("eligibility") || "keep");
  }, [open, searchParamsKey]);

  useEffect(() => {
    if (detailSelected) setOpen(false);
  }, [detailSelected]);

  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) restoreListDrawerFocus(triggerRef);
  }, []);

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const query = listFilterQuery(searchParams.toString(), entity, {
      q: keyword,
      type: venueTypes,
      image: binaryListValue(image.present, image.missing),
      imageIssue,
      coordinates: binaryListValue(coordinates.present, coordinates.missing),
      artistRelation: binaryListValue(artistRelation.present, artistRelation.missing),
      holdingRelation: binaryListValue(holdingRelation.present, holdingRelation.missing),
      presentation,
      schedule,
      eligibility,
    });
    navigate(router, pathname, query);
    close();
  };

  const reset = () => {
    setKeyword("");
    setVenueTypes([]);
    setImage({ present: true, missing: true });
    setImageIssue("");
    setCoordinates({ present: true, missing: true });
    setArtistRelation({ present: true, missing: true });
    setHoldingRelation({ present: true, missing: true });
    setPresentation("");
    setSchedule("current_upcoming");
    setEligibility("keep");
    navigate(router, pathname, listFilterQuery(searchParams.toString(), entity));
    close();
  };

  const toggleVenueType = (value: string, checked: boolean) => {
    setVenueTypes((current) => checked ? [...new Set([...current, value])] : current.filter((item) => item !== value));
  };

  return <>
    <AdminPublicationTabs entity={entity} status={publicationStatus ?? params.status} pendingStatus={publicationPendingStatus} onStatusChange={onPublicationStatusChange}/>
    {!detailSelected && <button
      ref={triggerRef}
      className="admin-list-filter-trigger"
      type="button"
      aria-label="検索・絞り込み"
      aria-expanded={open}
      aria-controls="admin-list-filter-drawer"
      onClick={() => { announceAdminListDrawer("search"); setOpen(true); }}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.7"/><path d="m16 16 4 4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg>
      <span>検索・絞り込み</span>
    </button>}
    <AdminListDrawer kind="search" open={open} eyebrow="LIST UTILITY" title="検索・絞り込み" labelledBy="admin-list-filter-drawer" initialFocusRef={qRef} onClose={close} bodyClassName="admin-list-filter-body" footer={<><button className="button secondary" type="button" onClick={reset}>リセット</button><button className="button" type="submit" form="admin-list-filter-form">適用</button></>}>
        <form id="admin-list-filter-form" className="admin-list-filter-form" onSubmit={apply}>
            <div className="field"><label htmlFor="admin-filter-q">キーワード</label><input ref={qRef} id="admin-filter-q" value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="名前・タイトルで検索"/></div>
            {entity === "venues" && <fieldset className="admin-filter-group admin-filter-group-stack">
              <legend>Venue Type（会場種別）</legend>
              {VENUE_TYPES.map(([value, label]) => <label className="admin-filter-check" key={value}><input type="checkbox" checked={venueTypes.includes(value)} onChange={(event) => toggleVenueType(value, event.target.checked)}/>{label}</label>)}
            </fieldset>}
            <BinaryCheckboxes legend="Image（画像）" value={image} onChange={setImage}/>
            {entity !== "exhibitions" && <div className="field"><label htmlFor="admin-filter-image-issue">画像の要確認項目</label><select id="admin-filter-image-issue" value={imageIssue} onChange={(event) => setImageIssue(event.target.value)}>{IMAGE_EXCEPTIONS.map(([value, label]) => <option value={value} key={value || "none"}>{label}</option>)}</select></div>}
            {entity === "venues" && <BinaryCheckboxes legend="Coordinates（座標）" value={coordinates} onChange={setCoordinates}/>}
            {entity === "venues" && <div className="field"><label htmlFor="admin-filter-eligibility">Eligibility（対象判定）</label><select id="admin-filter-eligibility" value={eligibility} onChange={(event) => setEligibility(event.target.value)}><option value="keep">Keep</option><option value="review">Review</option><option value="exclude">Exclude</option><option value="all">すべて</option></select></div>}
            {entity === "works" && <>
              <BinaryCheckboxes legend="Artist relation" value={artistRelation} onChange={setArtistRelation}/>
              <BinaryCheckboxes legend="Holding relation" value={holdingRelation} onChange={setHoldingRelation}/>
              <div className="field"><label htmlFor="admin-filter-presentation">Presentation</label><select id="admin-filter-presentation" value={presentation} onChange={(event) => setPresentation(event.target.value)}><option value="">すべて</option><option value="permanent">Permanent</option><option value="currently_displayed">Currently displayed</option></select></div>
            </>}
            {entity === "exhibitions" && <div className="field"><label htmlFor="admin-filter-schedule">開催期間</label><select id="admin-filter-schedule" value={schedule} onChange={(event) => setSchedule(normalizeExhibitionSchedule(event.target.value))}><option value="current_upcoming">開催中・開催予定</option><option value="past">終了</option><option value="unknown">会期不明</option><option value="all">すべて</option></select></div>}
        </form>
    </AdminListDrawer>
  </>;
}
