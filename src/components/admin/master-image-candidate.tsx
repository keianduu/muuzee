"use client";

/* eslint-disable @next/next/no-img-element */

import type { SourceImageCandidateRow } from "@/lib/admin/types";
import { candidateLicenseProfile, imageDiscoverySourceLabel } from "@/lib/admin/master-image";
import { candidateRightsDecision } from "@/lib/admin/primary-image-policy";
import { assessImageCandidateRights } from "@/lib/admin/image-rights-advisory";
import { AdminFeedback } from "./admin-feedback";
import { useState } from "react";
import { dispatchAdminMediaMutation, type AdminMediaEntity } from "@/lib/admin/media-asset-state";

function candidateMatchSummary(candidate: SourceImageCandidateRow) {
  const confirmedQid = candidate.candidate_match_confidence === 1 && /^Q\d+$/.test(candidate.candidate_entity_id || "");
  return {
    match: confirmedQid ? `確定QID · ${candidate.candidate_entity_id}` : candidate.candidate_match_confidence != null ? `一致度 ${candidate.candidate_match_confidence}` : "記録なし",
    depth: confirmedQid ? "確定QID" : candidate.candidate_match_threshold != null ? String(candidate.candidate_match_threshold) : "記録なし",
  };
}

export function LicenseSummary({ candidate }: { candidate: SourceImageCandidateRow }) {
  const profile = candidateLicenseProfile(candidate as unknown as Record<string, unknown>);
  return <div className="license-summary" aria-label="ライセンス条件の整理">
    <span>ライセンス</span><strong>{profile.license}</strong><span>利用可否</span><strong>{profile.usage}</strong>
    <span>商用利用</span><strong>{profile.commercialUse}</strong><span>加工・トリミング</span><strong>{profile.modification}</strong>
    <span>クレジット表記</span><strong>{profile.attribution}</strong><span>同一ライセンス継承</span><strong>{profile.shareAlike}</strong>
    {!profile.recognized && <><span>判定</span><strong>ライセンス原文を要確認</strong></>}
  </div>;
}

export function MasterImageCandidateCard({ candidate, subjectLabel, busy, onApproveRights, onRegister }: {
  candidate: SourceImageCandidateRow;
  subjectLabel: string;
  busy: boolean;
  onApproveRights: () => void;
  onRegister: () => void;
}) {
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const rightsDecision = candidateRightsDecision(candidate);
  const rejected = rightsDecision === "rejected";
  const needsConfirmation = rightsDecision === "review_required";
  const advisory = assessImageCandidateRights(candidate);
  const match = candidateMatchSummary(candidate);
  return <article className="card media-card">
    {candidate.thumbnail_url || candidate.image_url ? <img src={candidate.thumbnail_url || candidate.image_url} alt={`${subjectLabel} image candidate`}/> : <div className="thumb"/>}
    <p><span className="status">取得経路: {imageDiscoverySourceLabel(candidate.discovery_source)}</span></p>
    <p><span className={`status rights-advisory rights-advisory-${advisory.assessmentClass.toLowerCase()}`}>Advisory {advisory.assessmentClass}</span> {advisory.label}</p>
    <p className="muted">{advisory.reason}</p>
    <p className="muted"><strong>Provider:</strong> {candidate.provider || "記載なし"}</p>
    <p><span className="status">{candidate.review_status}</span> <span className={`status ${candidate.rights_status}`}>{candidate.rights_status === "approved" ? "明確に利用可能" : candidate.rights_status === "rejected" ? "明確に不可" : "記載なし・不明"}</span></p>
    <p><strong>Reported License: {candidate.license_short_name || "記載なし"}</strong></p>
    {(candidate.candidate_match_confidence != null || candidate.candidate_match_threshold != null) && <p className="muted"><strong>照合:</strong> {match.match}<br/><strong>探索深度:</strong> {match.depth}</p>}
    <LicenseSummary candidate={candidate}/>
    <p className="muted"><strong>Author:</strong> {candidate.author || "記載なし"}<br/><strong>Credit:</strong> {candidate.credit || "記載なし"}<br/><strong>Usage terms:</strong> {candidate.usage_terms || "記載なし"}{candidate.source_url && <><br/><a className="candidate-source-link" href={candidate.source_url} target="_blank" rel="noreferrer">データ元 ↗</a></>}</p>
    {needsConfirmation && !rejected && <label className="admin-rights-confirmation"><input type="checkbox" checked={rightsConfirmed} onChange={(event) => setRightsConfirmed(event.target.checked)}/><span>Evidenceと利用条件を確認し、このCandidateを利用可能と判断しました</span></label>}
    <div className="actions">
      {needsConfirmation && !rejected && <button type="button" className="button secondary" disabled={busy || !rightsConfirmed} onClick={onApproveRights}>Rightsを確認</button>}
      <button type="button" className="button" disabled={busy || rejected || candidate.rights_status !== "approved"} onClick={onRegister}>登録画像へ追加</button>
    </div>
    {rejected && <p className="muted">利用不可と記録された候補はRegistered Imageへ登録できません。</p>}
  </article>;
}

export function MasterImageCandidatePicker({ entity, ownerId, candidates, subjectLabel, onSelected }: {
  entity: AdminMediaEntity;
  ownerId: string;
  candidates: SourceImageCandidateRow[];
  subjectLabel: string;
  onSelected: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [selectionCommitted, setSelectionCommitted] = useState(false);

  async function completeSelection() {
    await onSelected();
    setMessage("");
  }

  async function approveRights(candidate: SourceImageCandidateRow) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/masters/${entity}/${ownerId}/image-candidates/${candidate.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "approve_rights", evidenceUrl: candidate.source_url }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Candidate Rights確認に失敗しました。");
      setMessage("Rightsを確認済みにしました。最新状態を再取得します。");
      await completeSelection();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Candidate Rights確認に失敗しました。");
    } finally { setBusy(false); }
  }
  async function register(candidate: SourceImageCandidateRow) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/masters/${entity}/${ownerId}/image-candidates/${candidate.id}/register`, { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "候補画像の登録に失敗しました。");
      if (body.asset) dispatchAdminMediaMutation({ entity, ownerId, asset: body.asset });
      setSelectionCommitted(true);
      if (entity !== "exhibitions") window.dispatchEvent(new CustomEvent("muuzee:master-updated", { detail: { entity, id: ownerId, preserveListOrder: true } }));
      await completeSelection();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "候補画像の登録に失敗しました。");
    } finally { setBusy(false); }
  }
  async function retryCompletion() {
    setBusy(true); setMessage("");
    try {
      await completeSelection();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "最新状態の取得に失敗しました。");
    } finally { setBusy(false); }
  }
  return <div className="candidate-picker"><p className="candidate-picker-count">確認できる候補 {candidates.length}件</p><div className="media-grid">{candidates.map((candidate) => <MasterImageCandidateCard key={candidate.id} candidate={candidate} subjectLabel={subjectLabel} busy={busy || selectionCommitted} onApproveRights={() => approveRights(candidate)} onRegister={() => register(candidate)}/>)}</div><AdminFeedback variant="error" message={message}/>{selectionCommitted && message && <div className="actions"><button type="button" className="button secondary" disabled={busy} onClick={retryCompletion}>最新状態を再取得</button></div>}</div>;
}
