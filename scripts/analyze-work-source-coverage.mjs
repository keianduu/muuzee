import { readFile } from "node:fs/promises";
import { parseApjShuzoResults } from "../src/lib/work-collection/apj-shuzo-client.ts";

const MANIFEST_PATH = new URL("../data/artist-acquisition/mvp-artist-seed-manifest.v4.json", import.meta.url);
const SOURCE_KEYS = ["apj", "artic", "metConstituent", "ngaConstituent", "tateArtist"];
export const CANDIDATE_CAPS = [5, 10, 20, 30, 50];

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

export function summarizeCandidateCaps(artists, caps = CANDIDATE_CAPS) {
  const categoryCounts = {};
  const sourceCaps = {};
  for (const artist of artists) {
    const category = artist.primarySelectionCategory || "unclassified";
    categoryCounts[category] = (categoryCounts[category] || 0) + 1;
    for (const evidence of artist.collectionEvidence || []) {
      const current = sourceCaps[evidence.source] || {
        artists: 0,
        documentedObjects: 0,
        caps: Object.fromEntries(caps.map((cap) => [cap, 0])),
      };
      const count = Math.max(0, Number(evidence.objectCount || 0));
      current.artists += 1;
      current.documentedObjects += count;
      for (const cap of caps) current.caps[cap] += Math.min(cap, count);
      sourceCaps[evidence.source] = current;
    }
  }
  const uniformTheoreticalCaps = Object.fromEntries(caps.map((cap) => [cap, artists.length * cap]));
  const tieredScenarios = {
    approximately_50k: {
      must_have: 20,
      exhibition: 10,
      discovery: 5,
    },
    approximately_100k: {
      must_have: 30,
      exhibition: 20,
      discovery: 10,
    },
  };
  return {
    categoryCounts,
    uniformTheoreticalCaps,
    tieredScenarios: Object.fromEntries(Object.entries(tieredScenarios).map(([key, limits]) => [key, {
      limits,
      theoreticalMaximum: Object.entries(limits).reduce(
        (sum, [category, cap]) => sum + (categoryCounts[category] || 0) * cap,
        0,
      ),
    }])),
    sourceCaps,
  };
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
        ? parseApjShuzoResults(response.body, { name: artist.name, name_en: artist.nameEn }, 50)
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
        candidateCount: Math.min(5, candidates.length),
        availableCandidateCount: candidates.length,
        candidateCountsByCap: Object.fromEntries(CANDIDATE_CAPS.map((cap) => [cap, Math.min(cap, candidates.length)])),
        holdingVenueCount: candidates.slice(0, 5).filter((candidate) => candidate.venueName).length,
        titleJaCount: candidates.slice(0, 5).filter((candidate) => candidate.titleJa).length,
        titleEnCount: candidates.slice(0, 5).filter((candidate) => candidate.titleEn).length,
        yearCount: candidates.slice(0, 5).filter((candidate) => candidate.yearText).length,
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
        availableCandidateCount: 0,
        candidateCountsByCap: Object.fromEntries(CANDIDATE_CAPS.map((cap) => [cap, 0])),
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
    availableCandidates: rows.reduce((sum, row) => sum + row.availableCandidateCount, 0),
    candidateCountsByCap: Object.fromEntries(CANDIDATE_CAPS.map((cap) => [
      cap,
      rows.reduce((sum, row) => sum + Number(row.candidateCountsByCap?.[cap] || 0), 0),
    ])),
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
      quantityReview: summarizeCandidateCaps(manifest.artists),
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
