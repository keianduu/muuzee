import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ExhibitionDataOperationCard } from "./exhibition-data-operation-card";
import { MasterDataOperationCard } from "./master-data-operation-card";
import { buildMasterOperatorOverview, buildUnavailableMasterOperatorOverview } from "@/lib/admin/data-acquisition-operator-overview";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/imports",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.stubGlobal("React", React);

const entities = ["venues", "artists", "works"] as const;
const venueNotStarted = { status: "not_started", linkedVenueCount: 0, latestRunStatus: null } as const;
const venueStarted = { status: "started", linkedVenueCount: 5, latestRunStatus: "completed" } as const;
const automaticOverview = {
  counts: { venuePending: 1, artistPending: 0, venueFailed: 0, artistFailed: 0 },
  items: [],
};
const exhibitionMetrics = { total: 12, published: 4, unpublished: 7, ended: 5 };

describe("Data Acquisition availability", () => {
  it("renders configured real zero counts as numeric zero", () => {
    const html = renderToStaticMarkup(<MasterDataOperationCard
      overviews={entities.map((entity) => buildMasterOperatorOverview(entity, 0, 0))}
      actionsEnabled
      venueAcquisition={venueNotStarted}
    />);
    expect(html.match(/<dd>0<\/dd>/g)).toHaveLength(9);
    expect(html).not.toContain("件数を取得できません。");
  });

  it("renders unavailable Master counts as dashes and disables Venue actions", () => {
    const html = renderToStaticMarkup(<MasterDataOperationCard
      overviews={entities.map(buildUnavailableMasterOperatorOverview)}
      actionsEnabled={false}
      venueAcquisition={{ status: "unavailable", linkedVenueCount: null, latestRunStatus: null }}
    />);
    expect(html.match(/<dd>—<\/dd>/g)).toHaveLength(9);
    expect(html.match(/件数を取得できません。/g)).toHaveLength(3);
    expect(html).not.toContain("<dd>0</dd>");
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    expect(html).toContain("初回取り込み状況を取得できません。");
    expect(html).toContain("初回取り込み後に情報更新を利用できます。");
  });

  it("keeps environment-dependent actions enabled when only count metrics are unavailable", () => {
    const html = renderToStaticMarkup(<MasterDataOperationCard
      overviews={entities.map(buildUnavailableMasterOperatorOverview)}
      actionsEnabled
      venueAcquisition={venueNotStarted}
    />);
    expect(html).toContain("件数を取得できません。");
    expect(html).not.toContain("disabled=\"");
  });

  it("renders only the failed Entity as unavailable while preserving the other counts", () => {
    const html = renderToStaticMarkup(<MasterDataOperationCard
      overviews={[
        buildMasterOperatorOverview("venues", 58, 4),
        buildUnavailableMasterOperatorOverview("artists"),
        buildMasterOperatorOverview("works", 57, 3),
      ]}
      actionsEnabled
      venueAcquisition={venueNotStarted}
    />);
    expect(html.match(/件数を取得できません。/g)).toHaveLength(1);
    expect(html.match(/<dd>—<\/dd>/g)).toHaveLength(3);
    expect(html).toContain("<dd>58</dd>");
    expect(html).toContain("<dd>57</dd>");
    expect(html).not.toContain("disabled=\"");
  });

  it("disables Exhibition update and automatic resolution actions when the environment is unavailable", () => {
    const html = renderToStaticMarkup(<ExhibitionDataOperationCard overview={automaticOverview} metricOverview={exhibitionMetrics} metricError={null} actionsEnabled={false}/>);
    expect(html).toContain("展示会データを更新する");
    expect(html).toContain("未処理を再試行");
    expect(html.match(/disabled=""/g)).toHaveLength(3);
  });

  it("does not invent an empty resolution state when the overview is unavailable", () => {
    const html = renderToStaticMarkup(<ExhibitionDataOperationCard overview={null} metricOverview={exhibitionMetrics} metricError={null} actionsEnabled={false}/>);
    expect(html).toContain("紐づけ状況を取得できません。");
    expect(html).not.toContain("Venue / Artistの要確認項目はありません。");
    expect(html).not.toContain("自動処理待ち <strong>0</strong>件");
    expect(html).not.toContain("自動で解決する");
  });

  it("renders Exhibition lifecycle metrics independently from update availability", () => {
    const html = renderToStaticMarkup(<ExhibitionDataOperationCard overview={automaticOverview} metricOverview={exhibitionMetrics} metricError={null} actionsEnabled/>);
    for (const label of ["MST", "公開", "非公開", "開催終了"]) expect(html).toContain(label);
    for (const value of ["12", "4", "7", "5"]) expect(html).toContain(`<dd>${value}</dd>`);
  });

  it("keeps Exhibition review available while requiring it before Apply", () => {
    const html = renderToStaticMarkup(<ExhibitionDataOperationCard overview={automaticOverview} metricOverview={{ total: null, published: null, unpublished: null, ended: null }} metricError="一部の件数を取得できませんでした。" actionsEnabled/>);
    expect(html.match(/<dd>—<\/dd>/g)).toHaveLength(4);
    expect(html).toContain("一部の件数を取得できませんでした。");
    expect(html).toContain('<button class="button secondary" type="button">変更内容を確認</button>');
    expect(html).toContain('<button class="button" type="button" disabled="">展示会データを更新する</button>');
    expect(html).toContain("先に変更内容を確認してください。確認した展示会だけを更新します。");
  });

  it("preserves normal configured nonzero counts", () => {
    const html = renderToStaticMarkup(<MasterDataOperationCard
      overviews={[
        buildMasterOperatorOverview("venues", 58, 12),
        buildMasterOperatorOverview("artists", 60, 3),
        buildMasterOperatorOverview("works", 64, 4),
      ]}
      actionsEnabled
      venueAcquisition={venueStarted}
    />);
    for (const value of ["58", "12", "46", "60", "3", "57", "64", "4"]) {
      expect(html).toContain(`<dd>${value}</dd>`);
    }
    expect(html).toContain("初回取り込み：進行中");
    expect(html).toContain("続きを取り込む");
    expect(html).toContain("変更内容を確認");
    expect(html).toContain("情報を更新する");
  });

  it("keeps Venue initial acquisition independent from the Master total", () => {
    const html = renderToStaticMarkup(<MasterDataOperationCard
      overviews={entities.map((entity) => buildMasterOperatorOverview(entity, 58, 4))}
      actionsEnabled
      venueAcquisition={venueNotStarted}
    />);
    expect(html).toContain("<dd>58</dd>");
    expect(html).toContain("初回取り込み：未実施");
    expect(html).toContain(">初回取り込み</button>");
    expect(html).toContain("初回取り込み後に情報更新を利用できます。");
    expect(html).not.toContain("変更内容を確認");
    expect(html).not.toContain("情報を更新する");
  });

  it("hides initial acquisition while preserving an eligible Periodic Refresh", () => {
    const html = renderToStaticMarkup(<MasterDataOperationCard
      overviews={entities.map((entity) => buildMasterOperatorOverview(entity, 58, 4))}
      actionsEnabled
      venueAcquisition={venueStarted}
      initialAcquisitionEnabled={false}
    />);
    expect(html).not.toContain("初回取り込み");
    expect(html).not.toContain("続きを取り込む");
    expect(html).toContain("変更内容を確認");
    expect(html).toContain("情報を更新する");
  });
});
