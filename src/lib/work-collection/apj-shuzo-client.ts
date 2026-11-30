import * as cheerio from "cheerio";
import { fetchText } from "@/lib/external/fetch-text";
import { exactNameMatch, explicitPresentation, parseExplicitYear } from "./mapping";
import type { WorkSourceCandidate } from "./types";

type ArtistTarget = {
  name: string;
  name_en?: string | null;
  aliases?: string[];
  apjArtistId?: string | null;
};

export function buildApjShuzoSearchUrl(artist: ArtistTarget) {
  const url = new URL("https://artplatform.go.jp/ja/collections");
  if (artist.apjArtistId) url.searchParams.set("artistID", artist.apjArtistId);
  else url.searchParams.set("keyword", artist.name);
  return url;
}

export function parseApjShuzoResults(html: string, artist: ArtistTarget, max = 5): WorkSourceCandidate[] {
  const $ = cheerio.load(html);
  const candidates: WorkSourceCandidate[] = [];
  $(".item").each((index, element) => {
    if (candidates.length >= max) return false;
    const item = $(element);
    const artistName = item.find(".artist .ja").first().text().trim() || item.find(".artist .en").first().text().trim();
    if (!artistName || !exactNameMatch(artist, artistName)) return;
    const link = item.find('a[href*="/collections/"]').first();
    const href = link.attr("href") || "";
    const externalId = href.split("/").filter(Boolean).pop() || item.attr("data-id") || "";
    const titleJa = item.find(".work-title-ja").first().text().trim() || null;
    const titleEn = item.find(".work-title-en").first().text().trim() || null;
    const originalElement = item.find(".work-title-original").first();
    const titleOriginal = originalElement.text().trim() || null;
    const originalLanguage = originalElement.attr("lang")?.trim() || null;
    const title = titleJa || titleOriginal || titleEn;
    if (!externalId || !title) return;
    const yearRaw = item.find(".isYear").first().text().trim() || null;
    const venueName = item.find('a[href*="/museums/"]').first().text().trim() || null;
    const year = parseExplicitYear(yearRaw);
    const displayText = item.find(".isDisplay, .display-status").text().trim();
    const accessionNumber = item.find(".inventory-number, .accession-number, .object-number").first().text().trim() || null;
    const presentation = explicitPresentation(displayText);
    candidates.push({
      externalId, sourceKey: "apj_shuzo", sourceUrl: new URL(href, "https://artplatform.go.jp").toString(), title,
      titleJa, titleEn, titleOriginal, originalLanguage, artistName, venueName, yearText: year.text, createdYearFrom: year.from, createdYearTo: year.to,
      holdingType: venueName ? "collection" : null, presentationType: presentation.type, presentationStatus: presentation.status,
      representativeScore: null, representativeReason: "unknown", accessionNumber, creatorVerified: true,
      raw: { externalId, title, titleJa, titleEn, titleOriginal, originalLanguage, artistName, venueName, year: yearRaw, displayText, accessionNumber, resultIndex: index },
    });
  });
  return candidates;
}

export function parseApjShuzoResponse(html: string, artist: ArtistTarget, max = 5) {
  const $ = cheerio.load(html);
  const sourceRows = $(".item").length;
  const knownEmpty = sourceRows === 0 && (
    $(".no-result, .no-results, .search-no-result, [data-search-empty]").length > 0
    || /(?:該当する作品はありません|検索結果はありません|No results)/i.test($.text())
  );
  if (sourceRows === 0 && !knownEmpty) {
    throw new Error("APJ SHUZO response schema is unknown; empty success was not accepted");
  }
  return {
    candidates: parseApjShuzoResults(html, artist, max),
    sourceRows,
    truncated: sourceRows > Math.min(5, Math.max(1, max)),
    page: 1,
    resultCeiling: Math.min(5, Math.max(1, max)),
  };
}

export async function searchApjShuzo(artist: ArtistTarget, max = 5) {
  const url = buildApjShuzoSearchUrl(artist);
  return parseApjShuzoResponse(await fetchText(url, 30_000), artist, Math.min(5, Math.max(1, max))).candidates;
}

export async function fetchApjShuzoAcquisitionPage(artist: ArtistTarget, max = 5) {
  if (!artist.apjArtistId) {
    throw new Error("APJ Work acquisition requires a reviewed exact APJ Artist ID");
  }
  const url = buildApjShuzoSearchUrl(artist);
  const html = await fetchText(url, 30_000);
  return {
    ...parseApjShuzoResponse(html, artist, Math.min(5, Math.max(1, max))),
    requestUrl: url.toString(),
    responseBytes: Buffer.byteLength(html),
  };
}
