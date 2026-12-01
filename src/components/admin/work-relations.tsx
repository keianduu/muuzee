"use client";

import { useState } from "react";
import { AdminFieldLabel } from "./admin-field-label";

type Relation = Record<string, unknown>;
type Option = { id: string; name: string };

function relationName(row: Relation, key: "artists" | "venues") {
  const value = row[key]; const record = Array.isArray(value) ? value[0] : value;
  return record && typeof record === "object" ? String((record as Record<string, unknown>).name || "未設定") : "未設定";
}

export function WorkRelations({ workId, artists, holdings, presentations }: { workId: string; artists: Relation[]; holdings: Relation[]; presentations: Relation[] }) {
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState("");
  const [artistOptions, setArtistOptions] = useState<Option[]>([]); const [venueOptions, setVenueOptions] = useState<Option[]>([]);
  const [presentationType, setPresentationType] = useState("permanent");
  const [presentationStatus, setPresentationStatus] = useState("unknown");
  async function search(entity: "artists" | "venues", q: string) {
    const response = await fetch(`/api/admin/master-options?entity=${entity}&q=${encodeURIComponent(q)}`); const body = await response.json();
    if (!response.ok) { setMessage(body.error || "Search failed"); return; }
    if (entity === "artists") setArtistOptions(body.options); else setVenueOptions(body.options);
  }
  async function mutate(method: "POST" | "DELETE", body: Record<string, unknown>) {
    setBusy(true); setMessage("");
    try { const response = await fetch(`/api/admin/masters/works/${workId}/relations`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const result = await response.json(); if (!response.ok) throw new Error(result.error || "Request failed"); setMessage(result.message); window.dispatchEvent(new CustomEvent("muuzee:master-updated", { detail: { entity: "works", id: workId, preserveListOrder: true } })); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Request failed"); } finally { setBusy(false); }
  }
  async function setVisibility(kind: "artist" | "holding", row: Relation, visibility: "public" | "hidden") {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/masters/works/${workId}/relations`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, relationId: row.id, visibility }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || "Request failed");
      setMessage(result.message); window.dispatchEvent(new CustomEvent("muuzee:master-updated", { detail: { entity: "works", id: workId, preserveListOrder: true } }));
    } catch (error) { setMessage(error instanceof Error ? error.message : "Request failed"); } finally { setBusy(false); }
  }
  function relationMeta(row: Relation) {
    return <><small className="muted">Source: {String(row.source || "manual")}{row.source_url ? <> · <a href={String(row.source_url)} target="_blank" rel="noreferrer">出典を開く</a></> : ""} · Resolved</small><br/><small className="muted">Visibility: {String(row.visibility_status || "public")}{row.visibility_overridden ? " · Manual override" : " · Source default"}</small></>;
  }
  return <section><h2>Relations</h2><div className="relation-grid">
    <article className="card"><h3>Artists</h3>{artists.map((row) => <div className="relation-row relation-row--managed" key={String(row.id)}><span><strong>{relationName(row, "artists")}</strong> <small className="muted">{String(row.role || "role未設定")}</small><br/>{relationMeta(row)}</span><div className="relation-actions"><label className="visibility-toggle"><input type="checkbox" checked={String(row.visibility_status || "public") === "public"} disabled={busy} onChange={(event) => setVisibility("artist", row, event.target.checked ? "public" : "hidden")}/><span>公開</span></label><button className="button danger" disabled={busy} onClick={() => mutate("DELETE", { kind: "artist", relationId: row.id })}>関連を解除</button></div></div>)}{!artists.length && <p className="empty-state">Artist relationはありません。</p>}<div className="field"><AdminFieldLabel label="Artistを検索" fieldKey="artist_search"/><input onChange={(event) => search("artists", event.target.value)} placeholder="名前で検索"/></div><div className="relation-options">{artistOptions.map((option) => <button className="button secondary" disabled={busy || artists.some((row) => String(row.artist_id) === option.id)} key={option.id} onClick={() => mutate("POST", { kind: "artist", targetId: option.id })}>+ {option.name}</button>)}</div></article>
    <article className="card"><h3>Holding Venues</h3>{holdings.map((row) => <div className="relation-row relation-row--managed" key={String(row.id)}><span><strong>{relationName(row, "venues")}</strong> <small className="muted">{String(row.holding_type || "collection")} / {String(row.inventory_number || "inventory未設定")}</small><br/>{relationMeta(row)}</span><div className="relation-actions"><label className="visibility-toggle"><input type="checkbox" checked={String(row.visibility_status || "public") === "public"} disabled={busy} onChange={(event) => setVisibility("holding", row, event.target.checked ? "public" : "hidden")}/><span>公開</span></label><button className="button danger" disabled={busy} onClick={() => mutate("DELETE", { kind: "holding", relationId: row.id })}>関連を解除</button></div></div>)}{!holdings.length && <p className="empty-state">Holding Venueはありません。</p>}<div className="field"><AdminFieldLabel label="Venueを検索" fieldKey="venue_search"/><input onChange={(event) => search("venues", event.target.value)} placeholder="会場名で検索"/></div><div className="relation-options">{venueOptions.map((option) => <button className="button secondary" disabled={busy || holdings.some((row) => String(row.venue_id) === option.id)} key={option.id} onClick={() => mutate("POST", { kind: "holding", targetId: option.id, holdingType: "collection" })}>+ {option.name}</button>)}</div></article>
    <article className="card"><h3>展示状態</h3><p className="muted">所蔵とは別に、出典で明示された場合のみ登録します。</p>{presentations.map((row) => <div className="relation-row" key={String(row.id)}><span>{relationName(row, "venues")} <small className="muted">{String(row.presentation_type)} / {String(row.status)}</small></span><button className="button danger" disabled={busy} onClick={() => mutate("DELETE", { kind: "presentation", relationId: row.id })}>関連を解除</button></div>)}{!presentations.length && <p className="empty-state">明示された展示状態はありません。</p>}<div className="field"><AdminFieldLabel htmlFor="presentation-type" label="展示種別" fieldKey="presentation_type"/><select id="presentation-type" value={presentationType} onChange={(event) => setPresentationType(event.target.value)}><option value="permanent">Permanent</option><option value="temporary">Temporary</option><option value="unknown">Unknown</option></select></div><div className="field"><AdminFieldLabel htmlFor="presentation-status" label="表示状態" fieldKey="status"/><select id="presentation-status" value={presentationStatus} onChange={(event) => setPresentationStatus(event.target.value)}><option value="currently_displayed">Currently displayed</option><option value="not_displayed">Not displayed</option><option value="unknown">Unknown</option></select></div><div className="relation-options">{venueOptions.map((option) => <button className="button secondary" disabled={busy} key={`presentation-${option.id}`} onClick={() => mutate("POST", { kind: "presentation", targetId: option.id, presentationType, status: presentationStatus })}>+ {option.name}</button>)}</div></article>
  </div>{message && <div className="notice">{message}</div>}</section>;
}
