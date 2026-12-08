import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");

describe("Data Acquisition unified IA", () => {
  it("renders exactly the two operator-first top-level operations", () => {
    const page = read("../../app/admin/imports/page.tsx");
    const master = read("./master-data-operation-card.tsx");
    const exhibition = read("./exhibition-data-operation-card.tsx");
    const daily = read("./daily-sync-form.tsx");
    const resolution = read("./targeted-resolution-form.tsx");
    const initial = read("./venue-initial-acquisition-form.tsx");
    const refresh = read("./venue-periodic-refresh-form.tsx");
    const content = [page, master, exhibition, daily, resolution, initial, refresh].join("\n");
    expect(page).toContain("<h1>データ取り込み</h1>");
    expect(master).toContain("Masterデータ");
    expect(exhibition).toContain("展示会データを更新する");
    expect(page.match(/OperationCard/g)).toHaveLength(4);
    for (const label of ["Venue", "Artist", "Works", "MST", "公開", "非公開"]) expect(master).toContain(label);
    expect(master).not.toContain("詳細 →");
    for (const entity of ["venues", "artists", "works"]) expect(master).toContain(`${entity}:`);
    expect(exhibition).not.toContain("詳細 →");
    for (const label of ["MST", "公開", "非公開", "開催終了"]) expect(exhibition).toContain(label);
    for (const removed of ["取り込み状況を確認する", "Venue / Artist情報を確認する", "Venue / Artist / Worksを定期更新する", "データごとの反映ルールを確認する", "過去データを一括取り込みする", "取り込み履歴を確認する"]) expect(content).not.toContain(removed);
  });

  it("loads only the selected same-screen summary and keeps the compatibility route", () => {
    const page = read("../../app/admin/imports/page.tsx");
    const compatibility = read("../../app/admin/imports/summary/page.tsx");
    const summaryContent = read("./data-acquisition-summary-content.tsx");
    expect(page).toContain("detailEntity ? getDataAcquisitionSummary(detailEntity) : Promise.resolve(null)");
    expect(page).toContain("DataAcquisitionSummaryDrawer");
    expect(compatibility).toContain("DataAcquisitionEntitySwitch");
    expect(compatibility).toContain("DataAcquisitionSummaryContent");
    expect(summaryContent).toContain("取得・公開状況");
    expect(summaryContent).toContain("取得履歴");
  });

  it("preserves the current execution boundaries without exposing Backfill or Source Policy", () => {
    const page = read("../../app/admin/imports/page.tsx");
    const master = read("./master-data-operation-card.tsx");
    const daily = read("./daily-sync-form.tsx");
    const resolution = read("./targeted-resolution-form.tsx");
    const initial = read("./venue-initial-acquisition-form.tsx");
    const refresh = read("./venue-periodic-refresh-form.tsx");
    const backfill = read("./import-form.tsx");
    expect(daily).toContain('fetch("/api/admin/imports/daily-sync"');
    expect(daily).toContain("変更内容を確認");
    expect(daily).toContain("展示会データを更新する");
    expect(resolution).toContain('fetch("/api/admin/imports/targeted-resolution"');
    expect(resolution).toContain("dryRun: false, batchSize: 10");
    expect(resolution).toContain("未処理を再試行");
    expect(resolution).not.toContain("解決内容を確認");
    expect(refresh).toContain('fetch("/api/admin/imports/master-refresh/venue"');
    expect(refresh).toContain("変更内容を確認");
    expect(refresh).toContain("情報を更新する");
    expect(page).toContain("actionsEnabled={masters.configured}");
    expect(refresh).toContain("if (!actionsEnabled) return");
    expect(daily).toContain("if (!actionsEnabled) return");
    expect(resolution).toContain("if (!actionsEnabled) return");
    expect(resolution).toContain("自動処理待ち");
    expect(resolution).toContain("要確認");
    expect(resolution).toContain("showAutomaticActions");
    expect(initial).toContain('fetch("/api/admin/venues/import/wikidata"');
    expect(initial).toContain('JSON.stringify({ mode: "count", count: VENUE_INITIAL_ACQUISITION_BATCH_SIZE })');
    expect(initial).toContain("VENUE_INITIAL_ACQUISITION_BATCH_SIZE = 5");
    expect(initial).not.toContain('mode: "full"');
    expect(initial).not.toContain("useEffect");
    expect(master).toContain("venueAcquisition.linkedVenueCount > 0");
    expect(master).toContain("初回取り込み後に情報更新を利用できます。");
    for (const technicalDetail of ["技術詳細", "Source走査", "Run ID"]) expect(refresh).not.toContain(technicalDetail);
    expect(refresh).not.toContain("事前確認");
    expect(daily).not.toContain("事前確認");
    expect(backfill).toContain('fetch("/api/admin/imports"');
    expect(page).not.toContain("ImportForm");
    expect(page).not.toContain("SourcePolicy");
    expect(page).not.toContain("getImportRuns");
  });

  it("uses full-corpus status counts instead of the bounded detail items", () => {
    const worker = read("../../lib/master-resolution/worker.ts");
    const presentation = read("../../lib/admin/data-acquisition-presentation.ts");
    expect(worker).toContain('venueFailed: entityCount("venue", "failed")');
    expect(worker).toContain('artistFailed: entityCount("artist", "failed")');
    expect(worker).toContain('venueAmbiguous: entityCount("venue", "ambiguous")');
    expect(worker).toContain('artistNoCandidate: entityCount("artist", "no_candidate")');
    expect(worker).toContain('select("id", { count: "exact", head: true })');
    expect(worker).toContain('.in("resolution_status", ["ambiguous", "no_candidate"])');
    expect(worker).toContain('.slice(0, 100)');
    expect(presentation).toContain('count("venuePending") + count("artistPending") + count("venueFailed") + count("artistFailed")');
  });

  it("keeps the operation stack as the single 32px spacing owner and uses white card surfaces", () => {
    const styles = read("../../app/globals.css");
    const master = read("./master-data-operation-card.tsx");
    expect(styles).toContain(".data-acquisition-operation-stack { display: grid; gap: var(--admin-space-section); }");
    expect(styles).toContain(".data-acquisition-operation-stack > .data-acquisition-operation { background: var(--white); }");
    expect(styles).toContain("--admin-space-8: 32px");
    expect(styles).toContain("--admin-space-section: var(--admin-space-8)");
    expect(master.match(/className=\"card /g)).toHaveLength(1);
    expect(master).not.toContain("Order 150");
    expect(master).not.toContain("Order 160");
  });

  it("keeps Presentation and Media policy safety implemented but out of the top-level UI", () => {
    const page = read("../../app/admin/imports/page.tsx");
    const policy = read("./source-policy-table.tsx");
    expect(page).not.toContain("Review Required");
    expect(policy).toContain('policy.assertion_type === "work_presentation" || policy.assertion_type === "media"');
    expect(policy).toContain("disabled={busy === key || reviewOnly}");
  });

  it("uses lightweight canonical Master counts and excludes merged Venue losers", () => {
    const query = read("../../lib/admin/data-acquisition-operator-overview.ts");
    expect(query).toContain('select("id", { count: "exact", head: true })');
    expect(query).toContain('query.is("merged_into_venue_id", null)');
    expect(query).toContain('query.eq("publication_status", "published")');
    expect(query).toContain("unpublished: Math.max(0, total - published)");
    expect(query).not.toContain("getDataAcquisitionSummary");
  });

  it("uses lightweight persisted Venue acquisition evidence", () => {
    const state = read("../../lib/admin/venue-initial-acquisition-state.ts");
    expect(state).toContain('.from("source_records")');
    expect(state).toContain('.select("id", { count: "exact", head: true })');
    expect(state).toContain('.not("venue_id", "is", null)');
    expect(state).toContain('.from("import_runs")');
    expect(state).toContain('.eq("operation_type", "wikidata_venue_import")');
    expect(state).toContain('.select("status")');
    expect(state).toContain('.in("status", ["completed", "partial"])');
    expect(state).not.toContain("getDataAcquisitionSummary");
  });
});
