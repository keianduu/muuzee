"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { dailySyncWindow } from "@/lib/exhibition-sync/policy";

export function DailySyncForm({ actionsEnabled = true }: { actionsEnabled?: boolean }) {
  const router = useRouter();
  const range = dailySyncWindow();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState("");
  async function run(dryRun: boolean) {
    if (!actionsEnabled) return;
    if (!dryRun && !window.confirm("展示会データを更新します。現在の条件で変更を反映します。続行しますか？")) return;
    setBusy(true); setResult(null); setError("");
    try {
      const response = await fetch("/api/admin/imports/daily-sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dryRun, sampleLimit: 20, backfillExisting: !dryRun }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Daily Sync failed");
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
  return <div className="exhibition-sync-operation" id="exhibition-daily-sync"><p className="data-acquisition-operation-meta">対象期間: {range.dateFrom} – {range.dateTo}</p><p>展示会を取り込み、既存Masterとの紐づけと安全に解決できる不足Venue / ArtistのDraft作成まで続けて実行します。</p><div className="actions"><button className="button secondary" type="button" disabled={busy || !actionsEnabled} onClick={() => run(true)}>変更内容を確認</button><button className="button" type="button" disabled={busy || !actionsEnabled} onClick={() => run(false)}>{busy ? "取り込み・紐づけ処理中…" : "展示会データを更新する"}</button></div>{!actionsEnabled && <p className="data-acquisition-empty-state">現在は更新操作を利用できません。</p>}{result && <div className="master-refresh-result" role="status"><strong>{result.dryRun ? "変更内容" : "更新結果"}</strong><p>確認件数 {String(result.scanned || 0)}件 · 新規展示会 {String(result.newExhibitions || 0)}件 · 更新 {String(result.changedExhibitions || 0)}件 · 既存Master再利用 {String(Math.max(0, resolved - newMasters))}件 · 新規Draft Master {String(newMasters)}件 · 要確認 {String(review || Number(result.venueTargetedHandoffs || 0) + Number(result.artistTargetedHandoffs || 0))}件 · エラー {String((Array.isArray(result.errors) ? result.errors.length : 0) + failed)}件</p>{Number(result.targetedResolutionPending || 0) > 0 && <p>Venue / Artistの未処理 {String(result.targetedResolutionPending)}件は台帳に保持されています。「未処理を再試行」から続行できます。</p>}{result.targetedResolutionError === true && <p>展示会の更新は完了しました。Venue / Artistの未処理分は「未処理を再試行」から再開できます。</p>}</div>}{error && <div className="error" role="alert">{error}</div>}</div>;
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
