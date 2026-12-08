import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MASTER_LIST_COLUMNS, formatVenueCoordinates, venueCoordinateMapUrl, venueCoordinatePresentation } from "@/lib/admin/admin-list-presentation";
import { AdminRelationCount } from "./admin-relation-count";

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");

describe("Admin simplified list columns", () => {
  it("keeps only the approved Venue columns", () => {
    expect(MASTER_LIST_COLUMNS.venues).toEqual(["会場", "種別", "座標", "関連", "更新"]);
    expect(MASTER_LIST_COLUMNS.venues).not.toEqual(expect.arrayContaining(["住所", "Tier", "Image Status", "Source", "Wikidata", "Completeness", "Publication"]));
  });

  it("keeps Artist identity and relation columns without diagnostics", () => {
    expect(MASTER_LIST_COLUMNS.artists).toEqual(["作家", "英語名", "国籍", "生没年", "関連", "更新"]);
    expect(MASTER_LIST_COLUMNS.artists).not.toEqual(expect.arrayContaining(["Tier", "Image Status", "Completeness", "Publication"]));
  });

  it("keeps adopted Work identity columns", () => {
    expect(MASTER_LIST_COLUMNS.works).toEqual(["作品", "作家", "制作年", "所蔵先", "更新"]);
    expect(MASTER_LIST_COLUMNS.works).not.toEqual(expect.arrayContaining(["Completeness", "Publication", "関連"]));
  });

  it("renders distinct Work and image candidate counts with a direct image editor link", () => {
    const html = renderToStaticMarkup(<AdminRelationCount items={[
      { kind: "work_candidates", count: 7 },
      { kind: "images", count: 3, href: "/admin/venues?selected=venue-1&amp;venueEdit=image" },
    ]}/>);
    expect(html).toContain('aria-label="作品候補 7件"');
    expect(html).toContain('aria-label="画像候補 3件。画像登録を開く"');
    expect(html).toContain('data-icon="artwork"');
    expect(html).toContain('data-icon="image-candidate"');
    expect(html).toContain('href="/admin/venues?selected=venue-1&amp;amp;venueEdit=image"');
    expect(html).not.toContain("exhibitions");
  });

  it("builds Google Maps links from exact coordinates while presenting four decimals", () => {
    expect(venueCoordinateMapUrl(35.681236, 139.767125)).toBe("https://www.google.com/maps/search/?api=1&query=35.681236%2C139.767125");
    expect(formatVenueCoordinates(35.681236, 139.767125)).toBe("35.6812, 139.7671");
    expect(venueCoordinatePresentation(35.681236, 139.767125)).toEqual({
      href: "https://www.google.com/maps/search/?api=1&query=35.681236%2C139.767125",
      label: "35.6812, 139.7671",
    });
  });

  it("does not create a Maps link from partial or invalid coordinates", () => {
    expect(venueCoordinatePresentation(35.681236, null)).toBeNull();
    expect(venueCoordinatePresentation(undefined, 139.767125)).toBeNull();
    expect(venueCoordinatePresentation("invalid", 139.767125)).toBeNull();
  });

  it("removes Source and Publication columns from Exhibition without changing schedule ownership", () => {
    const page = read("../../app/admin/exhibitions/page.tsx");
    const list = read("./exhibition-list.tsx");
    expect(list).not.toContain("<th>Source / sync</th>");
    expect(list).not.toContain("<th>Publication</th>");
    expect(page).toContain("canonicalizeExhibitionScheduleQuery");
    expect(list).not.toContain('{ kind: "artists", count: item.artist_count }');
    expect(list).toContain('{ kind: "images", count: item.image_candidate_count');
    expect(list).not.toContain("has_unresolved_artist");
    expect(list).toContain('imageEditorQuery(imageEditorBaseQuery, "exhibitions", item.id)');
  });

  it("replaces Exhibition relation counts with Work and image candidate counts for Venue and Artist", () => {
    const list = read("./master-list.tsx");
    expect(list).toContain('{ kind: "work_candidates", count: Number(row.work_candidate_count) || 0 }');
    expect(list).toContain('{ kind: "images", count: Number(row.image_candidate_count) || 0');
    expect(list).not.toContain('{ kind: "exhibitions", count: Number(row.exhibition_count)');
  });
});
