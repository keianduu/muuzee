import { describe, expect, it } from "vitest";
import { applyExhibitionPrimaryMediaUpdate, applyExhibitionPublicationUpdate, exhibitionListRowMatchesFilters, exhibitionMatchesSchedule, isExhibitionListUpdate, nextFocusIdAfterRemoval, occurrenceMatchesSchedule, type ExhibitionListRow } from "./exhibition-list-state";
import { mergeUniqueRows, rebuildLoadedRows } from "./master-list-state";
import type { MediaAssetRow } from "./types";

function row(id: string, publication_status = "draft"): ExhibitionListRow {
  return {
    id,
    title: `Exhibition ${id}`,
    updated_at: "2026-10-19T00:00:00Z",
    publication_status,
    occurrence: null,
    venue_resolution_status: "pending",
    artist_count: 0,
    image_candidate_count: 0,
    has_unresolved_artist: false,
    image: { kind: "missing", rights_status: null, thumbnail_url: null },
  };
}

describe("Exhibition list update state", () => {
  it("shows a newly registered Primary immediately without changing row order", () => {
    const asset = {
      id: "asset-1",
      exhibition_id: "b",
      is_primary: true,
      rights_status: "approved",
      signedUrl: "https://signed.example/exhibition.jpg",
    } as MediaAssetRow;
    const current = [row("a"), row("b"), row("c")];
    const next = applyExhibitionPrimaryMediaUpdate(current, { id: "b", asset });

    expect(next.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(next[1].image).toEqual({ kind: "primary", rights_status: "approved", thumbnail_url: asset.signedUrl });
    expect(next[0]).toBe(current[0]);
  });

  it("removes a newly published row from the unpublished queue immediately", () => {
    const current = [row("a"), row("b"), row("c")];
    const result = applyExhibitionPublicationUpdate(current, { id: "b", publication_status: "published" }, "unpublished");

    expect(result.rows.map((item) => item.id)).toEqual(["a", "c"]);
    expect(result.removed).toBe(true);
    expect(result.previousIndex).toBe(1);
    expect(nextFocusIdAfterRemoval(result.rows, result.previousIndex)).toBe("c");
  });

  it("removes an unpublished row from the published queue immediately", () => {
    const current = [row("a", "published"), row("b", "published"), row("c", "published")];
    const result = applyExhibitionPublicationUpdate(current, { id: "b", publication_status: "draft" }, "published");

    expect(result.rows.map((item) => item.id)).toEqual(["a", "c"]);
    expect(result.removed).toBe(true);
  });

  it("updates a row in place when it still belongs to the active tab", () => {
    const current = [row("a", "published"), row("b", "published")];
    const updated = row("b", "published");
    updated.title = "Updated";

    const result = applyExhibitionPublicationUpdate(current, { id: "b", publication_status: "published", row: updated }, "published");
    expect(result.rows.map((item) => item.id)).toEqual(["a", "b"]);
    expect(result.rows[1].title).toBe("Updated");
    expect(result.removed).toBe(false);
  });

  it("accepts only narrow Exhibition update payloads", () => {
    expect(isExhibitionListUpdate({ id: "exhibition-1", publication_status: "published" })).toBe(true);
    expect(isExhibitionListUpdate({ id: "exhibition-1" })).toBe(true);
    expect(isExhibitionListUpdate({ publication_status: "published" })).toBe(false);
    expect(isExhibitionListUpdate({ id: "exhibition-1", publication_status: 1 })).toBe(false);
  });

  it("appends bounded pages without duplicates", () => {
    const first = Array.from({ length: 50 }, (_, index) => row(String(index + 1)));
    const next = [row("50"), ...Array.from({ length: 20 }, (_, index) => row(String(index + 51)))];
    const appended = mergeUniqueRows(first, next);

    expect(appended).toHaveLength(70);
    expect(new Set(appended.map((item) => item.id)).size).toBe(70);
  });

  it("rebuilds the loaded boundary after an early row leaves page one", () => {
    const serverRows = Array.from({ length: 100 }, (_, index) => row(String(index + 1)));
    const afterRemoval = serverRows.filter((item) => item.id !== "10");
    const reconciled = rebuildLoadedRows([afterRemoval.slice(0, 50)]);

    expect(reconciled).toHaveLength(50);
    expect(reconciled.some((item) => item.id === "51")).toBe(true);
    expect(new Set(reconciled.map((item) => item.id)).size).toBe(50);
  });

  it("selects an occurrence summary that matches the active schedule filter", () => {
    const today = "2026-10-19";
    expect(occurrenceMatchesSchedule({ start_date: "2026-01-01", end_date: "2026-10-18" }, "past", today)).toBe(true);
    expect(occurrenceMatchesSchedule({ start_date: "2026-10-01", end_date: "2026-12-01" }, "current_upcoming", today)).toBe(true);
    expect(occurrenceMatchesSchedule({ start_date: null, end_date: null }, "unknown", today)).toBe(true);
    expect(occurrenceMatchesSchedule({ start_date: null, end_date: null }, "current_upcoming", today)).toBe(false);
  });

  it("keeps Exhibitions without active occurrences in unknown only", () => {
    const today = "2026-10-19";
    expect(exhibitionMatchesSchedule([], "unknown", today)).toBe(true);
    expect(exhibitionMatchesSchedule([], "current_upcoming", today)).toBe(false);
    expect(exhibitionMatchesSchedule([], "past", today)).toBe(false);
  });

  it("evaluates publication, image, keyword, and schedule membership for one refreshed row", () => {
    const today = "2026-10-19";
    const candidate = row("a");
    candidate.title = "Tokyo Modern Art";

    expect(exhibitionListRowMatchesFilters(candidate, { status: "unpublished", image: "missing", q: "modern", schedule: "unknown" }, today)).toBe(true);
    expect(exhibitionListRowMatchesFilters(candidate, { status: "published", schedule: "unknown" }, today)).toBe(false);
    expect(exhibitionListRowMatchesFilters({ ...candidate, image: { kind: "primary", rights_status: "approved", thumbnail_url: "/image.jpg" } }, { image: "missing", schedule: "unknown" }, today)).toBe(false);
    expect(exhibitionListRowMatchesFilters(candidate, { q: "impressionism", schedule: "unknown" }, today)).toBe(false);
    expect(exhibitionListRowMatchesFilters({ ...candidate, occurrence: { start_date: "2026-10-01", end_date: "2026-12-01", venue: null } }, { schedule: "unknown" }, today)).toBe(false);
  });
});
