import { createClient } from "@supabase/supabase-js";
import * as cheerio from "cheerio";
import { readFile } from "node:fs/promises";

export const MAX_SAMPLE_SIZE = 20;

export function assertLocalTarget(value) {
  const url = new URL(value);
  if (!(["127.0.0.1", "localhost"].includes(url.hostname))) {
    throw new Error("Works image source sample is LOCAL-only");
  }
  return url;
}

function absoluteUrl(value, pageUrl) {
  if (!value) return null;
  try {
    const url = new URL(value, pageUrl);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function workImageUrl(value, pageUrl) {
  const url = absoluteUrl(value, pageUrl);
  if (!url) return null;
  const path = new URL(url).pathname.toLowerCase();
  if (/\/(?:ogp(?:_ja)?\.png|logo(?:_[^/]*)?\.(?:svg|png|webp)|favicon\.ico)$/.test(path)) return null;
  return url;
}

export function parseWorkImageEvidenceHtml(html, pageUrl) {
  const $ = cheerio.load(html);
  const jsonLdImages = [];
  $('script[type="application/ld+json"]').each((_, element) => {
    try {
      const payload = JSON.parse($(element).text());
      const items = Array.isArray(payload) ? payload : [payload];
      for (const item of items) {
        const image = typeof item?.image === "string" ? item.image
          : typeof item?.image?.contentUrl === "string" ? item.image.contentUrl
            : typeof item?.contentUrl === "string" ? item.contentUrl : null;
        if (image) jsonLdImages.push(image);
      }
    } catch {
      // Invalid optional JSON-LD is not accepted as evidence.
    }
  });
  const imageUrl = [
    $("main img, article img, .work-detail img, .collection-detail img").first().attr("src"),
    ...jsonLdImages,
    $('meta[property="og:image"]').attr("content"),
    $('meta[name="twitter:image"]').attr("content"),
  ].map((value) => workImageUrl(value, pageUrl)).find(Boolean) || null;
  const licenseUrl = absoluteUrl($('a[rel~="license"]').attr("href"), pageUrl);
  const licenseText = [
    $('meta[name="license"]').attr("content"),
    $('[itemprop="license"]').attr("content"),
    $('[itemprop="license"]').text(),
    $('a[rel~="license"]').text(),
  ].map((value) => value?.trim()).find(Boolean) || null;
  const credit = [
    $('[itemprop="creditText"]').attr("content"),
    $('[itemprop="creditText"]').text(),
    $(".credit, .copyright, .rights").first().text(),
  ].map((value) => value?.trim()).find(Boolean) || null;
  return {
    imageUrl,
    imageHost: imageUrl ? new URL(imageUrl).hostname : null,
    licenseIdentifier: licenseText,
    licenseUrl,
    credit,
    rightsMetadataPresent: Boolean(licenseText || licenseUrl || credit),
  };
}

async function fetchText(url) {
  const target = new URL(url);
  if (target.hostname !== "artplatform.go.jp") throw new Error("Works sample permits only the official APJ origin");
  const startedAt = performance.now();
  const response = await fetch(url, {
    headers: {
      Accept: "text/html,application/xhtml+xml",
      "User-Agent": "MuuzeeLocalWorkImageReadiness/1.0 (https://github.com/keianduu/muuzee)",
    },
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.text();
  return {
    status: response.status,
    latencyMs: Math.round(performance.now() - startedAt),
    responseBytes: Buffer.byteLength(body),
    body,
  };
}

async function discoverBoundedApjSample(limit) {
  const manifest = JSON.parse(await readFile(new URL("../data/artist-acquisition/mvp-artist-seed-manifest.v4.json", import.meta.url), "utf8"));
  const artists = manifest.artists.filter((artist) => artist.identifiers?.apj).sort((left, right) => left.rank - right.rank);
  const works = [];
  const seen = new Set();
  let discoveryRequests = 0;
  for (const artist of artists) {
    if (works.length >= limit || discoveryRequests >= 20) break;
    const searchUrl = new URL("https://artplatform.go.jp/ja/collections");
    searchUrl.searchParams.set("artistID", artist.identifiers.apj);
    const response = await fetchText(searchUrl);
    discoveryRequests += 1;
    if (response.status < 200 || response.status >= 300) continue;
    const $ = cheerio.load(response.body);
    $(".item").each((_, element) => {
      if (works.length >= limit) return false;
      const item = $(element);
      const link = item.find('a[href*="/collections/"]').first();
      const href = link.attr("href");
      const sourceUrl = href ? new URL(href, "https://artplatform.go.jp").toString() : null;
      const externalId = sourceUrl?.split("/").filter(Boolean).pop() || null;
      const title = item.find(".work-title-ja").first().text().trim()
        || item.find(".work-title-original").first().text().trim()
        || item.find(".work-title-en").first().text().trim();
      const sourceArtistName = item.find(".artist .ja").first().text().trim() || item.find(".artist .en").first().text().trim();
      if (!sourceUrl || !externalId || !title || !sourceArtistName || seen.has(externalId)) return;
      seen.add(externalId);
      works.push({
        external_id: externalId,
        source_url: sourceUrl,
        title,
        source_artist_name: sourceArtistName,
        source_venue_name: item.find('a[href*="/museums/"]').first().text().trim() || null,
        accession_number: item.find(".inventory-number, .accession-number, .object-number").first().text().trim() || null,
        match_status: "bounded_public_sample",
        matched_work_id: null,
      });
    });
  }
  return { works, discoveryRequests };
}

export async function runWorkImageSourceSample({ db, limit = MAX_SAMPLE_SIZE, live = false }) {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SAMPLE_SIZE) {
    throw new Error(`--limit must be from 1 to ${MAX_SAMPLE_SIZE}`);
  }
  const { data: source, error: sourceError } = await db.from("data_sources")
    .select("id,key,name,terms_url").eq("key", "apj_shuzo").single();
  if (sourceError || !source) throw sourceError || new Error("APJ SHUZO source is missing");
  const { data, error } = await db.from("work_import_candidates")
    .select("id,external_id,source_url,title,source_artist_name,source_venue_name,accession_number,match_status,matched_work_id")
    .eq("data_source_id", source.id).eq("match_status", "imported")
    .order("external_id", { ascending: true }).limit(limit);
  if (error) throw error;
  let sampleRows = data || [];
  let sampleBasis = "local_imported_works";
  let discoveryRequests = 0;
  if (!sampleRows.length && live) {
    const discovered = await discoverBoundedApjSample(limit);
    sampleRows = discovered.works;
    discoveryRequests = discovered.discoveryRequests;
    sampleBasis = "bounded_official_apj_fallback";
  }
  const rows = [];
  for (const item of sampleRows) {
    const identity = {
      title: Boolean(item.title),
      artist: Boolean(item.source_artist_name),
      holdingVenue: Boolean(item.source_venue_name),
      accessionNumber: Boolean(item.accession_number),
      exactSourceId: Boolean(item.external_id),
      canonicalWork: Boolean(item.matched_work_id),
    };
    let page = null;
    let evidence = { imageUrl: null, imageHost: null, licenseIdentifier: null, licenseUrl: null, credit: null, rightsMetadataPresent: false };
    let errorMessage = null;
    if (live) {
      try {
        page = await fetchText(item.source_url);
        if (page.status >= 200 && page.status < 300) evidence = parseWorkImageEvidenceHtml(page.body, item.source_url);
        else errorMessage = `http_${page.status}`;
      } catch (caught) {
        errorMessage = caught instanceof Error ? caught.message : "request_failed";
      }
    }
    rows.push({
      externalId: item.external_id,
      sourceUrl: item.source_url,
      identity,
      identityEvidenceCount: Object.values(identity).filter(Boolean).length,
      imagePresent: Boolean(evidence.imageUrl),
      imageHost: evidence.imageHost,
      rightsMetadataPresent: evidence.rightsMetadataPresent,
      licenseIdentifier: evidence.licenseIdentifier,
      licenseUrl: evidence.licenseUrl,
      creditPresent: Boolean(evidence.credit),
      rightsDecision: "needs_review",
      pageStatus: page?.status ?? null,
      latencyMs: page?.latencyMs ?? null,
      responseBytes: page?.responseBytes ?? 0,
      error: errorMessage,
    });
  }
  return {
    target: "LOCAL",
    source: { key: source.key, name: source.name, termsUrl: source.terms_url },
    mode: live ? "bounded_live" : "database_evidence_only",
    sampleBasis,
    discoveryRequests,
    sampledWorks: rows.length,
    imagePresent: rows.filter((row) => row.imagePresent).length,
    rightsMetadataPresent: rows.filter((row) => row.rightsMetadataPresent).length,
    strongIdentityEvidence: rows.filter((row) => row.identityEvidenceCount >= 4).length,
    providerFailures: rows.filter((row) => row.error).length,
    automaticRightsApproval: 0,
    rows,
  };
}

export async function main() {
  if (!process.argv.includes("--local")) throw new Error("Explicit --local is required");
  const url = assertLocalTarget(process.env.NEXT_PUBLIC_SUPABASE_URL || "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!key) throw new Error("LOCAL SUPABASE_SERVICE_ROLE_KEY is required");
  const index = process.argv.indexOf("--limit");
  const limit = index >= 0 ? Number(process.argv[index + 1]) : MAX_SAMPLE_SIZE;
  const db = createClient(url.toString(), key, { auth: { persistSession: false, autoRefreshToken: false } });
  const result = await runWorkImageSourceSample({ db, limit, live: process.argv.includes("--live") });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (!process.env.VITEST) await main();
