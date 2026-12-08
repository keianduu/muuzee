import React, { type MouseEvent } from "react";

type RelationKind = "exhibitions" | "works" | "work_candidates" | "artists" | "venues" | "images";

const RELATION_LABELS: Record<RelationKind, string> = {
  exhibitions: "展覧会",
  works: "作品",
  work_candidates: "作品候補",
  artists: "アーティスト",
  venues: "会場",
  images: "画像候補",
};

function RelationIcon({ kind }: { kind: RelationKind }) {
  if (kind === "exhibitions") return <svg aria-hidden="true" viewBox="0 0 16 16"><rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M5 3V1.8M11 3V1.8M5 6.5h6M5 9h4"/></svg>;
  if (kind === "works" || kind === "work_candidates") return <svg aria-hidden="true" data-icon="artwork" viewBox="0 0 16 16"><path d="M8 2.25a5.75 5.75 0 1 0 0 11.5h1.05a1.35 1.35 0 0 0 .66-2.53.75.75 0 0 1 .36-1.4H11A2.75 2.75 0 0 0 13.75 7 4.75 4.75 0 0 0 8 2.25Z"/><circle cx="5.25" cy="6" r=".65"/><circle cx="7.6" cy="4.75" r=".65"/><circle cx="10.05" cy="5.35" r=".65"/></svg>;
  if (kind === "artists") return <svg aria-hidden="true" viewBox="0 0 16 16"><circle cx="8" cy="5" r="2.25"/><path d="M3.5 13c.4-2.4 2-3.8 4.5-3.8s4.1 1.4 4.5 3.8"/></svg>;
  if (kind === "images") return <svg aria-hidden="true" data-icon="image-candidate" viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><circle cx="6" cy="6" r="1"/><path d="m4 11 2.5-2.5L8.5 10l1.5-1.5 2 2"/></svg>;
  return <svg aria-hidden="true" viewBox="0 0 16 16"><path d="M2 6.2 8 2l6 4.2M3 6.5h10M4 6.5v5.8M7 6.5v5.8M10 6.5v5.8M13 6.5v5.8M2.5 13h11"/></svg>;
}

export type AdminRelationCountItem = { kind: RelationKind; count: number; href?: string; onActivate?: () => void };

export function AdminRelationCount({ items }: { items: AdminRelationCountItem[] }) {
  return <span className="admin-relation-counts" role="group" aria-label="関連件数">
    {items.map(({ kind, count, href, onActivate }) => {
      const label = `${RELATION_LABELS[kind]} ${count}件`;
      const className = `admin-relation-count${count === 0 ? " is-zero" : ""}${href ? " is-actionable" : ""}`;
      const content = <><RelationIcon kind={kind}/><span aria-hidden="true">{count}</span></>;
      if (!href) return <span className={className} aria-label={label} title={label} key={kind}>{content}</span>;
      const activate = (event: MouseEvent<HTMLAnchorElement>) => {
        event.stopPropagation();
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onActivate?.();
      };
      return <a className={className} aria-label={`${label}。画像登録を開く`} title={`${label}。画像登録を開く`} href={href} onClick={activate} key={kind}>{content}</a>;
    })}
  </span>;
}
