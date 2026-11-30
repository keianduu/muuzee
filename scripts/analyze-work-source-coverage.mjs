import { readFile } from "node:fs/promises";
import { parseApjShuzoResults } from "../src/lib/work-collection/apj-shuzo-client.ts";

const MANIFEST_PATH = new URL("../data/artist-acquisition/mvp-artist-seed-manifest.v4.json", import.meta.url);
const SOURCE_KEYS = ["apj", "artic", "metConstituent", "ngaConstituent", "tateArtist"];

export function selectApjCoverageSample(artists, size = 12) {
  const eligible = artists
    .filter((artist) => artist.identifiers?.apj)
    .sort((left, right) => left.rank - right.rank);
  if (eligible.length <= size) return eligible;
  return Array.from({ length: size }, (_, index) => {
    const position = Math.round(index * (eligible.length - 1) / (size - 1));
    return eligible[position];
  });
}

export function summarizeManifestWorkEvidence(artists) {
  const sourceIdentifierCoverage = Object.fromEntries(SOURCE_KEYS.map((key) => [
    key,
    artists.filter((artist) => artist.identifiers?.[key]).length,
  ]));
  const collectionEvidence = {};
  for (const artist of artists) {
    for (const evidence of artist.collectionEvidence || []) {
      const current = collectionEvidence[evidence.source] || { artists: 0, documentedObjects: 0, cap3: 0, cap5: 0 };
      current.artists += 1;
      current.documentedObjects += Number(evidence.objectCount || 0);
      current.cap3 += Math.min(3, Number(evidence.objectCount || 0));
      current.cap5 += Math.min(5, Number(evidence.objectCount || 0));
      collectionEvidence[evidence.source] = current;
    }
  }
  return { sourceIdentifierCoverage, collectionEvidence };
}

async function fetchPublicText(url, accept) {
  const startedAt = performance.now();
  const response = await fetch(url, {
    headers: {
      Accept: accept,
      "User-Agent": "MuuzeeWorkCoveragePhaseA/1.0 (https://github.com/keianduu/muuzee)",
    },
    signal: AbortSignal.timeout(60_000),
  });
  const body = await response.text();
  return {
    status: response.status,
    latencyMs: Math.round(performance.now() - startedAt),
    responseBytes: Buffer.byteLength(body),
    body,
  };
}

export async function runLiveApjSample(sample) {
  const rows = [];
  for (const artist of sample) {
    const url = new URL("https://artplatform.go.jp/ja/collections");
    url.searchParams.set("artistID", artist.identifiers.apj);
    try {
      const response = await fetchPublicText(url, "text/html");
      const candidates = response.status >= 200 && response.status < 300
        ? parseApjShuzoResults(response.body, { name: artist.name, name_en: artist.nameEn }, 5)
        : [];
      const venueNameCounts = Object.fromEntries([...candidates.reduce((counts, candidate) => {
        if (candidate.venueName) counts.set(candidate.venueName, (counts.get(candidate.venueName) || 0) + 1);
        return counts;
      }, new Map()).entries()]);
      rows.push({
        rank: artist.rank,
        qid: artist.qid,
        artist: artist.name,
        apjArtistId: artist.identifiers.apj,
        category: artist.primarySelectionCategory,
        regions: artist.exhibitionRegions,
        status: response.status,
        latencyMs: response.latencyMs,
        responseBytes: response.responseBytes,
        candidateCount: candidates.length,
        holdingVenueCount: candidates.filter((candidate) => candidate.venueName).length,
        titleJaCount: candidates.filter((candidate) => candidate.titleJa).length,
        titleEnCount: candidates.filter((candidate) => candidate.titleEn).length,
        yearCount: candidates.filter((candidate) => candidate.yearText).length,
        venueNames: Object.keys(venueNameCounts),
        venueNameCounts,
      });
    } catch (error) {
      rows.push({
        rank: artist.rank,
        qid: artist.qid,
        artist: artist.name,
        apjArtistId: artist.identifiers.apj,
        category: artist.primarySelectionCategory,
        regions: artist.exhibitionRegions,
        status: null,
        latencyMs: null,
        responseBytes: 0,
        candidateCount: 0,
        holdingVenueCount: 0,
        titleJaCount: 0,
        titleEnCount: 0,
        yearCount: 0,
        venueNames: [],
        venueNameCounts: {},
        error: error instanceof Error ? error.message : "request_failed",
      });
    }
  }
  return rows;
}

export async function probeTomuco() {
  const url = new URL("https://museumcollection.tokyo/works/");
  url.searchParams.set("output", "json");
  url.searchParams.set("artist_name", "草間彌生");
  url.searchParams.set("limit", "1");
  url.searchParams.set("offset", "0");
  try {
    const response = await fetchPublicText(url, "application/ld+json, application/json");
    return {
      status: response.status,
      latencyMs: response.latencyMs,
      responseBytes: response.responseBytes,
      available: response.status >= 200 && response.status < 300,
    };
  } catch (error) {
    return {
      status: null,
      latencyMs: null,
      responseBytes: 0,
      available: false,
      error: error instanceof Error ? error.message : "request_failed",
    };
  }
}

function summarizeLive(rows) {
  const latencies = rows.flatMap((row) => row.latencyMs === null ? [] : [row.latencyMs]).sort((a, b) => a - b);
  const percentile = (fraction) => latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * fraction))] : null;
  const candidates = rows.reduce((sum, row) => sum + row.candidateCount, 0);
  return {
    sampledArtists: rows.length,
    successfulRequests: rows.filter((row) => row.status && row.status >= 200 && row.status < 300).length,
    artistFound: rows.filter((row) => row.candidateCount > 0).length,
    candidates,
    holdingVenuePresent: rows.reduce((sum, row) => sum + row.holdingVenueCount, 0),
    titleJaPresent: rows.reduce((sum, row) => sum + row.titleJaCount, 0),
    titleEnPresent: rows.reduce((sum, row) => sum + row.titleEnCount, 0),
    yearPresent: rows.reduce((sum, row) => sum + row.yearCount, 0),
    responseBytes: rows.reduce((sum, row) => sum + row.responseBytes, 0),
    latencyP50Ms: percentile(0.5),
    latencyP95Ms: percentile(0.95),
  };
}

export async function main() {
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, "utf8"));
  const sample = selectApjCoverageSample(manifest.artists, 12);
  const live = process.argv.includes("--live");
  const apjRows = live ? await runLiveApjSample(sample) : [];
  const tomuco = live ? await probeTomuco() : null;
  const report = {
    generatedAt: new Date().toISOString(),
    mode: live ? "bounded_live" : "manifest_only",
    manifest: {
      version: manifest.version,
      checksum: manifest.checksum,
      artists: manifest.artists.length,
      ...summarizeManifestWorkEvidence(manifest.artists),
    },
    sample: sample.map((artist) => ({
      rank: artist.rank,
      qid: artist.qid,
      artist: artist.name,
      apjArtistId: artist.identifiers.apj,
      category: artist.primarySelectionCategory,
      regions: artist.exhibitionRegions,
    })),
    apj: live ? { summary: summarizeLive(apjRows), rows: apjRows } : null,
    tomuco,
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (!process.env.VITEST) {
  await main();
}
