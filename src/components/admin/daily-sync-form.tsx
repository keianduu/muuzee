"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { dailySyncWindow } from "@/lib/exhibition-sync/policy";

export function normalizeSafeDailySyncErrors(errors: unknown) {
  if (!Array.isArray(errors)) return [];
  return errors.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const value = item as Record<string, unknown>;
    const externalId = typeof value.externalId === "string" ? value.externalId : null;
    const stage = typeof value.stage === "string" ? value.stage : null;
    const code = typeof value.code === "string" && /^[A-Z0-9]{5}$/.test(value.code) ? value.code : null;
    return stage ? [{ externalId, stage, code }] : [];
  });
}

export function DailySyncForm({ actionsEnabled = true, explicitExternalIds = [] }: { actionsEnabled?: boolean; explicitExternalIds?: string[] }) {
  const router = useRouter();
  const range = dailySyncWindow();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState("");
  const [approvedExternalIds, setApprovedExternalIds] = useState<string[]>([]);
  async function run(dryRun: boolean) {
    if (!actionsEnabled) return;
    if (!dryRun && !approvedExternalIds.length) return;
    if (!dryRun && !window.confirm(`確認済みの展示会${approvedExternalIds.length}件を更新します。続行しますか？`)) return;
    if (dryRun) setApprovedExternalIds([]);
    setBusy(true); setResult(null); setError("");
    try {
      const request = dryRun
        ? { dryRun: true, sampleLimit: 5, backfillExisting: false, ...(explicitExternalIds.length ? { externalIds: explicitExternalIds } : {}) }
        : { dryRun: false, sampleLimit: approvedExternalIds.length, backfillExisting: false, externalIds: approvedExternalIds };
      const response = await fetch("/api/admin/imports/daily-sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Daily Sync failed");
      if (dryRun) {
        const externalIds = Array.isArray(body.externalIds)
          ? body.externalIds.filter((value: unknown): value is string => typeof value === "string")
          : [];
        if (externalIds.length !== Number(body.discovered || 0) || externalIds.length > 5) throw new Error("Daily Sync scope verification failed");
        setApprovedExternalIds(externalIds);
      } else {
        setApprovedExternalIds([]);
      }
      if (!dryRun) {
        const handoff = body.resolutionHandoff as { mentionIds?: string[] } | undefined;
        const mentionIds = Array.isArray(handoff?.mentionIds) ? handoff.mentionIds : [];
        if (mentionIds.length) {
          try {
            const startedAt = Date.now();
            let aggregate: Record<string, unknown> | null = null;
            let previousRemaining = Number.POSITIVE_INFINITY;
            for (let batch = 0; batch < 20 && Date.now() - startedAt < 220_000; batch += 1) {
              const resolutionResponse = await fetch("/api/admin/imports/targeted-resolution", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dryRun: false, batchSize: 50, mentionIds }) });
              const resolution = await resolutionResponse.json();
              if (!resolutionResponse.ok) throw new Error(resolution.error || "Targeted resolution failed");
              aggregate = aggregateResolution(aggregate, resolution);
              const remaining = Number(resolution.continuation?.remaining || 0);
              if (resolution.fatalError) {
                body.targetedResolutionError = true;
                break;
              }
              if (!remaining || remaining >= previousRemaining) break;
              previousRemaining = remaining;
            }
            body.targetedResolution = aggregate;
            body.targetedResolutionPending = Number((aggregate?.continuation as { remaining?: unknown } | undefined)?.remaining || 0);
          } catch {
            body.targetedResolutionError = true;
          }
        }
      }
      setResult(body); router.refresh();
    } catch { setError("展示会データを確認できませんでした。時間をおいて再度お試しください。"); }
    finally { setBusy(false); }
  }
  const targeted = result?.targetedResolution as Record<string, unknown> | null | undefined;
  const venue = (targeted?.venue || {}) as Record<string, number>;
  const artist = (targeted?.artist || {}) as Record<string, number>;
  const resolved = Number(venue.resolved_existing || 0) + Number(venue.resolved_new_master || 0) + Number(artist.resolved_existing || 0) + Number(artist.resolved_new_master || 0);
  const newMasters = Number(venue.resolved_new_master || 0) + Number(artist.resolved_new_master || 0);
  const review = Number(venue.eligibility_review || 0) + Number(venue.ambiguous || 0) + Number(venue.no_candidate || 0) + Number(artist.ambiguous || 0) + Number(artist.no_candidate || 0);
  const failed = Number(venue.failed || 0) + Number(artist.failed || 0);
  const safeErrors = normalizeSafeDailySyncErrors(result?.errors);
  return <div className="exhibition-sync-operation" id="exhibition-daily-sync"><p className="data-acquisition-operation-meta">対象期間: {range.dateFrom} – {range.dateTo}</p>{explicitExternalIds.length > 0 && <p className="data-acquisition-operation-meta">検証対象を指定ID {explicitExternalIds.length}件に限定しています。</p>}<p>展示会を取り込み、既存Masterとの紐づけと安全に解決できる不足Venue / ArtistのDraft作成まで続けて実行します。</p><div className="actions"><button className="button secondary" type="button" disabled={busy || !actionsEnabled} onClick={() => run(true)}>変更内容を確認</button><button className="button" type="button" disabled={busy || !actionsEnabled || !approvedExternalIds.length} onClick={() => run(false)}>{busy ? "取り込み・紐づけ処理中…" : "展示会データを更新する"}</button></div>{actionsEnabled && !approvedExternalIds.length && <p className="data-acquisition-empty-state">先に変更内容を確認してください。確認した展示会だけを更新します。</p>}{!actionsEnabled && <p className="data-acquisition-empty-state">現在は更新操作を利用できません。</p>}{result && <div className="master-refresh-result" role="status"><strong>{result.dryRun ? "変更内容" : "更新結果"}</strong><p>確認件数 {String(result.scanned || 0)}件 · 新規展示会 {String(result.newExhibitions || 0)}件 · 更新 {String(result.changedExhibitions || 0)}件 · 既存Master再利用 {String(Math.max(0, resolved - newMasters))}件 · 新規Draft Master {String(newMasters)}件 · 要確認 {String(review || Number(result.venueTargetedHandoffs || 0) + Number(result.artistTargetedHandoffs || 0))}件 · エラー {String((Array.isArray(result.errors) ? result.errors.length : 0) + failed)}件 · 処理時間 {String(result.durationMs || 0)}ms</p>{Array.isArray(result.externalIds) && result.externalIds.length > 0 && <p className="data-acquisition-operation-meta">対象ID: {result.externalIds.join(", ")}</p>}{safeErrors.length > 0 && <ul aria-label="安全なエラー分類">{safeErrors.map((item, index) => <li key={`${item.externalId || "operation"}-${item.stage}-${index}`}>{item.externalId ? `${item.externalId}: ` : ""}{item.stage}{item.code ? ` (${item.code})` : ""}</li>)}</ul>}{Number(result.targetedResolutionPending || 0) > 0 && <p>Venue / Artistの未処理 {String(result.targetedResolutionPending)}件は台帳に保持されています。「未処理を再試行」から続行できます。</p>}{result.targetedResolutionError === true && <p>展示会の更新は完了しました。Venue / Artistの未処理分は「未処理を再試行」から再開できます。</p>}</div>}{error && <div className="error" role="alert">{error}</div>}</div>;
}

const RESOLUTION_OUTCOMES = ["resolved_existing", "resolved_new_master", "eligibility_review", "ambiguous", "no_candidate", "failed", "skipped"] as const;
function aggregateResolution(current: Record<string, unknown> | null, next: Record<string, unknown>) {
  if (!current) return next;
  const merged: Record<string, unknown> = { ...current, ...next, scanned: Number(current.scanned || 0) + Number(next.scanned || 0), durationMs: Number(current.durationMs || 0) + Number(next.durationMs || 0) };
  for (const entity of ["venue", "artist"] as const) {
    const before = (current[entity] || {}) as Record<string, number>;
    const after = (next[entity] || {}) as Record<string, number>;
    merged[entity] = Object.fromEntries(RESOLUTION_OUTCOMES.map((outcome) => [outcome, Number(before[outcome] || 0) + Number(after[outcome] || 0)]));
  }
  return merged;
}
