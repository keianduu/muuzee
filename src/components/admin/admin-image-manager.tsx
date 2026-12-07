"use client";

/* eslint-disable @next/next/no-img-element */

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import type { AdminMediaEntity } from "@/lib/admin/media-asset-state";
import type { MediaAssetRow, SourceImageCandidateRow } from "@/lib/admin/types";
import { displayStatus } from "@/lib/admin/master-labels";
import { MasterImageCandidateCard } from "./master-image-candidate";
import { AdminDeleteButton } from "./admin-icon-button";
import { AdminFieldLabel } from "./admin-field-label";
import { AdminFeedback } from "./admin-feedback";
import { AdminPanelButton } from "./admin-panel-button";
import { EMPTY_MEDIA_ASSETS, useImmediateMediaAssets } from "./use-immediate-media-assets";
import { dispatchAdminMediaMutation } from "@/lib/admin/media-asset-state";

const DEFAULT_SOURCE_TYPE_OPTIONS = [
  { value: "official_press", label: "Official press" },
  { value: "open_collection", label: "Open collection" },
  { value: "wikimedia", label: "Wikimedia" },
  { value: "direct", label: "Direct permission" },
  { value: "other", label: "Other" },
] as const;

function RegisteredMediaCard({ asset, index, busy, onRemove, onApproveRights, onSetPrimary }: { asset: MediaAssetRow; index: number; busy: boolean; onRemove: () => void; onApproveRights: () => void; onSetPrimary: () => void }) {
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  return <article className="card media-card">
    {asset.signedUrl ? <Image src={asset.signedUrl} alt="" width={640} height={400} unoptimized priority={index === 0}/> : <div className="thumb"/>}
    <p><strong>{asset.original_filename || "Image"}</strong><br/><span className={`status ${asset.rights_status}`}>{displayStatus(asset.rights_status)}</span>{asset.is_primary && <> <span className="status approved">メイン画像</span></>}</p>
    {asset.rights_status === "needs_review" && <><label className="admin-rights-confirmation"><input type="checkbox" checked={rightsConfirmed} onChange={(event) => setRightsConfirmed(event.target.checked)}/><span>利用条件を確認し、この登録画像を利用可能と判断しました</span></label><button type="button" className="button secondary" data-admin-rights-remediation disabled={busy || !rightsConfirmed} onClick={onApproveRights}>Rightsを確認して利用可能にする</button></>}
    {!asset.is_primary && <button type="button" className="button secondary" disabled={busy || asset.rights_status !== "approved"} onClick={onSetPrimary}>メイン画像に設定</button>}
    <AdminDeleteButton disabled={busy} onClick={onRemove}/>
  </article>;
}

export function AdminImageManager({ entity, ownerId, subjectLabel, initialAssets, busy, candidates, onUpload, onRemove, onApproveRights, onOpenImageCandidate, sourceTypeOptions = DEFAULT_SOURCE_TYPE_OPTIONS, defaultSourceType = "other" }: {
  entity: AdminMediaEntity;
  ownerId: string;
  subjectLabel: string;
  initialAssets?: MediaAssetRow[];
  busy: boolean;
  candidates: SourceImageCandidateRow[];
  onUpload: (form: FormData) => Promise<void>;
  onRemove: (asset: MediaAssetRow) => void;
  onApproveRights: (asset: MediaAssetRow) => void;
  onOpenImageCandidate?: (candidateId: string | null) => void;
  onSetPrimary?: (candidate: SourceImageCandidateRow, approveRights: boolean) => void;
  sourceTypeOptions?: ReadonlyArray<{ value: string; label: string }>;
  defaultSourceType?: string;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [imageUrl, setImageUrl] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [previewFailed, setPreviewFailed] = useState(false);
  const [operationBusy, setOperationBusy] = useState(false);
  const [operationMessage, setOperationMessage] = useState("");
  const [candidateRights, setCandidateRights] = useState<Record<string, string>>({});
  const objectUrl = useMemo(() => file ? URL.createObjectURL(file) : "", [file]);
  useEffect(() => () => { if (objectUrl) URL.revokeObjectURL(objectUrl); }, [objectUrl]);
  const trimmedUrl = imageUrl.trim();
  const validRemotePreview = (() => { try { return new URL(trimmedUrl).protocol === "https:"; } catch { return false; } })();
  const previewUrl = objectUrl || (validRemotePreview ? trimmedUrl : "");
  const showPreview = Boolean(previewUrl && !previewFailed);
  const assets = useImmediateMediaAssets(initialAssets ?? EMPTY_MEDIA_ASSETS, entity, ownerId);
  const reviewCandidates = candidates
    .filter((candidate) => candidate.is_active !== false && candidate.review_status !== "rejected")
    .map((candidate) => candidateRights[candidate.id] ? { ...candidate, rights_status: candidateRights[candidate.id] } : candidate);
  const inlineCandidates = reviewCandidates.length === 1 || !onOpenImageCandidate ? reviewCandidates : [];

  async function candidateAction(candidate: SourceImageCandidateRow, action: "approve" | "register") {
    setOperationBusy(true); setOperationMessage("");
    try {
      const response = await fetch(action === "approve"
        ? `/api/admin/masters/${entity}/${ownerId}/image-candidates/${candidate.id}`
        : `/api/admin/masters/${entity}/${ownerId}/image-candidates/${candidate.id}/register`, action === "approve"
        ? { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "approve_rights", evidenceUrl: candidate.source_url }) }
        : { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "画像操作に失敗しました。");
      if (action === "approve") setCandidateRights((current) => ({ ...current, [candidate.id]: "approved" }));
      if (body.asset) dispatchAdminMediaMutation({ entity, ownerId, asset: body.asset as MediaAssetRow });
      setOperationMessage(body.message || "完了しました。");
      window.dispatchEvent(new CustomEvent("muuzee:master-updated", { detail: { entity, id: ownerId, preserveListOrder: true, invalidateCore: false } }));
    } catch (error) { setOperationMessage(error instanceof Error ? error.message : "画像操作に失敗しました。"); }
    finally { setOperationBusy(false); }
  }

  async function setMediaPrimary(asset: MediaAssetRow) {
    setOperationBusy(true); setOperationMessage("");
    try {
      const response = await fetch(`/api/admin/masters/${entity}/${ownerId}/media/${asset.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "set_primary" }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "メイン画像の変更に失敗しました。");
      if (body.asset) dispatchAdminMediaMutation({ entity, ownerId, asset: body.asset as MediaAssetRow });
      setOperationMessage(body.message || "メイン画像を変更しました。");
      window.dispatchEvent(new CustomEvent("muuzee:master-updated", { detail: { entity, id: ownerId, preserveListOrder: true, invalidateCore: false } }));
    } catch (error) { setOperationMessage(error instanceof Error ? error.message : "メイン画像の変更に失敗しました。"); }
    finally { setOperationBusy(false); }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file && !validRemotePreview) { setPreviewError("画像ファイルまたは有効なHTTPS画像URLを指定してください。"); return; }
    setPreviewError("");
    await onUpload(new FormData(event.currentTarget));
  }

  return <div className="admin-image-manager">
    <section data-admin-image-section="registered"><h2>登録画像</h2>{assets.length ? <div className="media-grid">{assets.map((asset, index) => <RegisteredMediaCard key={asset.id} asset={asset} index={index} busy={busy || operationBusy} onRemove={() => onRemove(asset)} onApproveRights={() => onApproveRights(asset)} onSetPrimary={() => setMediaPrimary(asset)}/>)}</div> : <div className="admin-image-placeholder" role="img" aria-label="登録画像なし">No Image</div>}</section>
    <section className="candidate-section" data-admin-image-section="candidates"><div className="section-heading-row"><div><h2>画像候補</h2><p className="muted">確認できる候補 {reviewCandidates.length}件 · Rights確認と登録は別操作です</p></div>{reviewCandidates.length > 1 && onOpenImageCandidate && <AdminPanelButton data-secondary-trigger="image" onClick={() => onOpenImageCandidate(null)}>画像候補を選択</AdminPanelButton>}</div>{inlineCandidates.length > 0 && <div className="media-grid">{inlineCandidates.map((candidate) => <MasterImageCandidateCard key={candidate.id} candidate={candidate} subjectLabel={subjectLabel} busy={busy || operationBusy} onApproveRights={() => candidateAction(candidate, "approve")} onRegister={() => candidateAction(candidate, "register")}/>)}</div>}{!reviewCandidates.length && <p className="empty-state">画像候補はありません。</p>}</section>
    <form className="card admin-image-registration" data-admin-image-section="registration" onSubmit={submit}>
      <h2>画像登録</h2>
      {showPreview && <div className="admin-image-preview" aria-live="polite"><img src={previewUrl} alt="登録前プレビュー" onLoad={() => { setPreviewError(""); setPreviewFailed(false); }} onError={() => { setPreviewFailed(true); setPreviewError("画像をPreviewできません。URL側でhotlinkが制限されている可能性があります。"); }}/></div>}
      <AdminFeedback variant="error" message={previewError}/>
      <div className="admin-image-source-grid"><div className="field"><AdminFieldLabel htmlFor={`${entity}-image-file`} label="画像ファイル" fieldKey="file"/><input id={`${entity}-image-file`} name="file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={(event) => { setFile(event.target.files?.[0] || null); setPreviewError(""); setPreviewFailed(false); }}/></div><div className="admin-image-or" aria-hidden="true">または</div><div className="field"><AdminFieldLabel htmlFor={`${entity}-image-url`} label="画像URL" fieldKey="image_url"/><input id={`${entity}-image-url`} name="image_url" type="url" placeholder="https://…" value={imageUrl} onChange={(event) => { setImageUrl(event.target.value); setPreviewError(""); setPreviewFailed(false); }}/><small className="muted">ファイルを選択した場合はファイルを優先します。</small></div></div>
      <div className="admin-image-metadata"><div className="field"><AdminFieldLabel label="出典種別" fieldKey="source_type"/><select name="source_type" required defaultValue={defaultSourceType}>{sourceTypeOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}</select></div><div className="field"><AdminFieldLabel label="データ元URL（任意）" fieldKey="source_url"/><input name="source_url" type="url"/><small className="muted">画像URLではなく、可能なら出典ページを入力します。</small></div><div className="field"><AdminFieldLabel label="クレジット（任意）" fieldKey="credit"/><input name="credit"/></div><div className="field"><AdminFieldLabel label="利用期限" fieldKey="valid_until"/><input name="valid_until" type="date"/></div><div className="field"><AdminFieldLabel label="利用条件メモ（任意）" fieldKey="usage_note"/><textarea name="usage_note"/></div></div>
      <label className="admin-rights-confirmation"><input name="rights_confirmed" type="checkbox" value="true" required/><span>利用条件を確認し、この画像を利用可能として登録する</span></label>
      <div className="actions"><button className="button" disabled={busy}>登録</button></div>
    </form>
    <AdminFeedback variant={operationMessage.includes("失敗") || operationMessage.includes("できません") ? "error" : "success"} message={operationMessage}/>
  </div>;
}
