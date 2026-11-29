#!/usr/bin/env node
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { buildMomaArtistCandidates, parseCsv } from "./lib/artist-seed-manifest.mjs";
import { buildUnambiguousAuthorityMap, classifyMetCreatorRole } from "./lib/artist-eligibility-audit.mjs";
import { incrementalManifestOptions } from "./lib/artist-manifest-cli.mjs";
import {
  ARTIST_SEED_V3_MAX,
  buildArtistSeedManifestV3,
  mergeArtistEvidenceV3,
  selectionEligibility,
} from "./lib/artist-seed-manifest-v3.mjs";

const DATA_DIR = resolve("data/artist-acquisition");
const OUTPUT = resolve(DATA_DIR, "mvp-artist-seed-manifest.v4.json");
const COLLECTION_OUTPUT = resolve(DATA_DIR, "museum-collection-evidence.v4.json");
const MOMA_OUTPUT = resolve(DATA_DIR, "moma-exhibition-evidence.v3.json");
const BENCHMARK_OUTPUT = resolve(DATA_DIR, "artist-quality-benchmark.v4.json");
const REPORT_OUTPUT = resolve(DATA_DIR, "artist-selection-size-comparison.v4.json");
const CURRENT_VERSION = "2026-11-29.4";
const CURRENT_ALLOWED_QIDS = resolve(DATA_DIR, "artist-eligibility-allowed-qids.v4.json");
const USER_AGENT = "MuuzeeArtistSeedManifest/3.0 (+https://github.com/keianduu/muuzee)";
const PINNED = Object.freeze({
  met: "529e5730e811439e1900429da21d8ea6486688f0",
  nga: "343e6d65fc7d3e8f7ab6465af6e1a93ea30d8f38",
  tate: "a51d8afc988ed083557e2950f4d0b644e7719f4a",
  moma: "5e1ce97416613068832255bdc4ddccc0fec7c508",
});

function option(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function flag(name) {
  return process.argv.includes(name);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function qid(value) {
  return String(value || "").match(/Q\d+/)?.[0] || null;
}

function splitPipe(value) {
  return String(value || "").split("|").map((item) => item.trim());
}

function parseCsvRecord(record) {
  const values = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < record.length; index += 1) {
    const character = record[index];
    if (quoted) {
      if (character === '"' && record[index + 1] === '"') { value += '"'; index += 1; }
      else if (character === '"') quoted = false;
      else value += character;
    } else if (character === '"') quoted = true;
    else if (character === ",") { values.push(value); value = ""; }
    else value += character;
  }
  values.push(value.replace(/\r$/, ""));
  return values;
}

function completeCsvRecord(value) {
  let quoted = false;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] !== '"') continue;
    if (quoted && value[index + 1] === '"') index += 1;
    else quoted = !quoted;
  }
  return !quoted;
}

async function* csvRows(path) {
  const input = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  let headers = null;
  let pending = "";
  for await (const line of input) {
    pending = pending ? `${pending}\n${line}` : line;
    if (!completeCsvRecord(pending)) continue;
    const values = parseCsvRecord(pending);
    pending = "";
    if (!headers) {
      headers = values;
      headers[0] = headers[0].replace(/^\uFEFF/, "");
      continue;
    }
    yield Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
  }
  if (pending) throw new Error(`Incomplete quoted CSV record in ${path}`);
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

function collectionRow(map, identity) {
  if (!identity.qid) return null;
  const row = map.get(identity.qid) || {
    qid: identity.qid,
    name: identity.name || identity.qid,
    nameEn: identity.nameEn || identity.name || identity.qid,
    identifiers: {},
    collections: new Map(),
  };
  if (row.name === row.qid && identity.name) row.name = identity.name;
  if (row.nameEn === row.qid && identity.nameEn) row.nameEn = identity.nameEn;
  for (const [key, value] of Object.entries(identity.identifiers || {})) {
    if (value) row.identifiers[key] = value;
  }
  map.set(identity.qid, row);
  return row;
}

function addCollection(map, identity, evidence) {
  const row = collectionRow(map, identity);
  if (!row) return;
  // Collection evidence is one aggregate per museum source and exact QID.
  // A source may expose several historical constituent IDs for one authority;
  // keeping each as a separate museum would inflate breadth and file size.
  const key = `${evidence.source}:${identity.qid}`;
  const current = row.collections.get(key) || { ...evidence, objectCount: 0, classificationCounts: {} };
  current.objectCount += Number(evidence.objectCount || 1);
  for (const classification of evidence.classifications || []) {
    const value = String(classification || "").trim();
    if (value) current.classificationCounts[value] = (current.classificationCounts[value] || 0) + 1;
  }
  current.creatorRoles = [...new Set([...(current.creatorRoles || []), ...(evidence.creatorRoles || [])].filter(Boolean))].sort();
  row.collections.set(key, current);
}

async function metEvidence(path, target) {
  for await (const row of csvRows(path)) {
    const qids = splitPipe(row["Artist Wikidata URL"]);
    const names = splitPipe(row["Artist Display Name"]);
    const identifiers = splitPipe(row["Constituent ID"]);
    const roles = splitPipe(row["Artist Role"]);
    for (let index = 0; index < qids.length; index += 1) {
      const artistQid = qid(qids[index]);
      const role = roles[index] || "";
      if (!artistQid || classifyMetCreatorRole(role) !== "creator") continue;
      addCollection(target, {
        qid: artistQid,
        name: names[index],
        nameEn: names[index],
        identifiers: { metConstituent: identifiers[index] || null },
      }, {
        source: "met-open-access",
        sourceRecordId: identifiers[index] || artistQid,
        museum: "The Metropolitan Museum of Art",
        objectCount: 1,
        url: identifiers[index] ? `https://www.metmuseum.org/art/collection/search#!?artist=${encodeURIComponent(names[index] || identifiers[index])}` : "https://www.metmuseum.org/art/collection",
        license: "CC0-1.0",
        classifications: [row.Classification],
        creatorRoles: [role],
      });
    }
  }
}

async function ngaEvidence(constituentsPath, relationsPath, target) {
  const counts = new Map();
  for await (const row of csvRows(relationsPath)) {
    if (row.roletype !== "artist" || /^(?:artist after|related artist)$/i.test(row.role || "")) continue;
    counts.set(row.constituentid, (counts.get(row.constituentid) || 0) + 1);
  }
  for await (const row of csvRows(constituentsPath)) {
    const artistQid = qid(row.wikidataid);
    const objectCount = counts.get(row.constituentid) || 0;
    if (!artistQid || objectCount < 1) continue;
    addCollection(target, {
      qid: artistQid,
      name: row.preferreddisplayname,
      nameEn: row.forwarddisplayname || row.preferreddisplayname,
      identifiers: { ngaConstituent: row.constituentid, ulan: row.ulanid || null },
    }, {
      source: "nga-open-data",
      sourceRecordId: row.constituentid,
      museum: "National Gallery of Art",
      objectCount,
      url: "https://www.nga.gov/artworks/free-images-and-open-access",
      license: "CC0-1.0",
    });
  }
}

function tateIdFromExternal(value) {
  return String(value || "").match(/-(\d+)$/)?.[1] || null;
}

async function tateEvidence(artistsPath, artworksPath, mappingPath, target) {
  const mapping = await readJson(mappingPath);
  const authorityMapping = buildUnambiguousAuthorityMap(
    mapping.results?.bindings || [],
    (row) => tateIdFromExternal(row.external?.value),
  );
  const idToQid = authorityMapping.resolved;
  const names = new Map();
  for await (const row of csvRows(artistsPath)) names.set(row.id, row);
  const counts = new Map();
  for await (const row of csvRows(artworksPath)) {
    if (!idToQid.has(row.artistId) || !/^artist$/i.test(row.artistRole || "")) continue;
    counts.set(row.artistId, (counts.get(row.artistId) || 0) + 1);
  }
  for (const [artistId, objectCount] of counts) {
    const artistQid = idToQid.get(artistId);
    const row = names.get(artistId) || {};
    addCollection(target, {
      qid: artistQid,
      name: row.name,
      nameEn: row.name,
      identifiers: { tateArtist: artistId },
    }, {
      source: "tate-collection",
      sourceRecordId: artistId,
      museum: "Tate",
      objectCount,
      url: row.url || "https://www.tate.org.uk/art/artists",
      license: "CC0-1.0",
      creatorRoles: ["Artist"],
    });
  }
  return { ambiguousAuthorityIds: [...authorityMapping.ambiguous].map(([externalId, qids]) => ({ externalId, qids })) };
}

function collectionSnapshot(collections, inputChecksums) {
  return {
    schemaVersion: 1,
    generatedFrom: {
      met: { commit: PINNED.met, license: "CC0-1.0", inputSha256: inputChecksums.met },
      nga: { commit: PINNED.nga, license: "CC0-1.0", constituentSha256: inputChecksums.ngaConstituents, relationSha256: inputChecksums.ngaRelations },
      tate: { commit: PINNED.tate, license: "CC0-1.0", artistSha256: inputChecksums.tateArtists, artworkSha256: inputChecksums.tateArtworks, qidMappingSha256: inputChecksums.tateQidMap },
    },
    artists: [...collections.values()].map((row) => ({ ...row, collections: [...row.collections.values()].sort((left, right) => left.source.localeCompare(right.source)) }))
      .sort((left, right) => left.qid.localeCompare(right.qid, "en", { numeric: true })),
  };
}

async function fileChecksum(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function momaPool(path) {
  const buffer = await readFile(path);
  const rows = parseCsv(new TextDecoder("windows-1252").decode(buffer));
  const candidates = buildMomaArtistCandidates(rows);
  return {
    schemaVersion: 2,
    source: "moma-exhibition-history",
    metadata: { sourceUrl: `https://github.com/MuseumofModernArt/exhibitions/tree/${PINNED.moma}`, datasetSha256: sha256(buffer), queryBoundary: "MoMA 1929-1989 Artist-role rows with exact Wikidata ID" },
    artists: candidates.map((candidate) => ({
      qid: candidate.qid,
      name: candidate.name,
      nameEn: candidate.nameEn,
      identifiers: { viaf: candidate.viafId, ulan: candidate.ulanId },
      exhibitions: [...candidate.evidence.values()],
    })),
  };
}

function heldOutPool(pool, source, fromYear) {
  const values = [];
  for (const artist of pool.artists || []) {
    for (const exhibition of artist.exhibitions || []) {
      if (Number(exhibition.year) < fromYear) continue;
      values.push({ qid: artist.qid, source, year: exhibition.year, exhibitionId: exhibition.sourceExhibitionId });
    }
  }
  return values;
}

function buildCollectionBreadthBenchmark(candidates, limit = 250) {
  return [...candidates]
    .filter((candidate) => {
      const eligible = selectionEligibility(candidate);
      return eligible.must_have && !candidate.mustHaveReference;
    })
    .sort((left, right) => {
      const leftCollections = [...left.collections.values()];
      const rightCollections = [...right.collections.values()];
      const score = (values) => new Set(values.map((item) => item.source)).size * 10_000 + values.reduce((sum, item) => sum + item.objectCount, 0);
      return score(rightCollections) - score(leftCollections) || left.qid.localeCompare(right.qid, "en", { numeric: true });
    })
    .slice(0, limit)
    .map((candidate) => ({ qid: candidate.qid, name: candidate.name, basis: "official-collection breadth proxy; not an independent art-historical prominence measure" }));
}

function benchmarkSnapshot(input) {
  return {
    schemaVersion: 1,
    independence: "The cross-era prominence benchmark is frozen outside the selector and never passed as a preference. The 250-Artist collection-breadth proxy is explicitly not a prominence benchmark. Held-out exhibition rows are excluded from selection pools.",
    caveats: [
      "Held-out exhibition inputs contain only source rows with exact QID resolution; unresolved source participants are not available in the committed derived snapshots and therefore are reported as unavailable rather than excluded from a claimed all-participant rate.",
      "No eligible independent Europe exhibition archive was adopted in Phase B.2 after SIKART rights review; Europe held-out coverage remains unmeasured.",
    ],
    importantReference: input.mustHaveReference.artists,
    collectionBreadth: input.collectionBreadth,
    independentFamous: input.independentFamous,
    heldOutExhibition: input.heldOutExhibition,
  };
}

function removeHeldOut(pool, fromYear) {
  return {
    ...pool,
    artists: (pool.artists || []).map((artist) => ({
      ...artist,
      exhibitions: (artist.exhibitions || []).filter((item) => Number(item.year) < fromYear),
    })).filter((artist) => artist.exhibitions.length),
  };
}

async function fetchJson(url, attempt = 1) {
  const response = await fetch(url, { headers: { "user-agent": USER_AGENT, accept: "application/json" } });
  if ((response.status === 429 || response.status >= 500) && attempt < 6) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, attempt * 1_000));
    return fetchJson(url, attempt + 1);
  }
  if (!response.ok) throw new Error(`Wikidata request failed: ${response.status}`);
  return response.json();
}

function entityIds(entity, property) {
  return (entity?.claims?.[property] || []).map((claim) => claim?.mainsnak?.datavalue?.value?.id).filter((value) => /^Q\d+$/.test(value));
}

async function wikidataMetadata(qids) {
  if (!flag("--refresh-wikidata") || flag("--skip-wikidata")) return {};
  const entities = {};
  const fetchEntities = async (ids) => {
    for (let offset = 0; offset < ids.length; offset += 50) {
      const url = new URL("https://www.wikidata.org/w/api.php");
      Object.entries({ action: "wbgetentities", ids: ids.slice(offset, offset + 50).join("|"), props: "labels|claims", languages: "ja|en", languagefallback: "1", format: "json", origin: "*" }).forEach(([key, value]) => url.searchParams.set(key, value));
      Object.assign(entities, (await fetchJson(url)).entities || {});
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 120));
    }
  };
  await fetchEntities(qids);
  const references = [...new Set(qids.flatMap((value) => [...entityIds(entities[value], "P106"), ...entityIds(entities[value], "P101")]))];
  await fetchEntities(references);
  return Object.fromEntries(qids.map((value) => {
    const entity = entities[value];
    const labels = (property) => entityIds(entity, property).map((id) => entities[id]?.labels?.ja?.value || entities[id]?.labels?.en?.value).filter(Boolean);
    return [value, { nameJa: entity?.labels?.ja?.value || null, nameEn: entity?.labels?.en?.value || null, occupations: labels("P106"), fieldOfWork: labels("P101") }];
  }));
}

async function main() {
  const cli = await incrementalManifestOptions(process.argv.slice(2), {
    output: OUTPUT,
    version: CURRENT_VERSION,
  });
  const allowedQids = cli.allowedQids || (!cli.incremental && !cli.revision ? await readJson(CURRENT_ALLOWED_QIDS) : null);
  const paths = {
    met: resolve(option("--met-csv", "/tmp/muuzee-met-objects.csv")),
    ngaConstituents: resolve(option("--nga-constituents", "/tmp/muuzee-nga-constituents.csv")),
    ngaRelations: resolve(option("--nga-relations", "/tmp/muuzee-nga-objects-constituents.csv")),
    tateArtists: resolve(option("--tate-artists", "/tmp/muuzee-tate-artists.csv")),
    tateArtworks: resolve(option("--tate-artworks", "/tmp/muuzee-tate-artworks.csv")),
    tateQidMap: resolve(option("--tate-qid-map", "/tmp/muuzee-tate-qid-map.json")),
    moma: resolve(option("--moma-csv", "/tmp/muuzee-moma-exhibitions.csv")),
  };
  const collectionOutput = resolve(option("--collection-output", COLLECTION_OUTPUT));
  const benchmarkOutput = resolve(option("--benchmark-output", BENCHMARK_OUTPUT));
  const reportOutput = resolve(option("--report-output", REPORT_OUTPUT));
  let collections;
  if (flag("--refresh-collection-sources")) {
    const collectionMap = new Map();
    await Promise.all([
      metEvidence(paths.met, collectionMap),
      ngaEvidence(paths.ngaConstituents, paths.ngaRelations, collectionMap),
      tateEvidence(paths.tateArtists, paths.tateArtworks, paths.tateQidMap, collectionMap),
    ]);
    const checksums = Object.fromEntries(await Promise.all(Object.entries(paths).filter(([key]) => key !== "moma").map(async ([key, path]) => [key, await fileChecksum(path)])));
    collections = collectionSnapshot(collectionMap, checksums);
  } else {
    collections = await readJson(collectionOutput);
  }
  const moma = flag("--refresh-moma") ? await momaPool(paths.moma) : await readJson(MOMA_OUTPUT);
  const [apj, aic, mustHaveReference, significanceEvidence, previousManifest, prominenceBenchmark] = await Promise.all([
    readJson(resolve(DATA_DIR, "apj-exhibition-evidence.v2.json")),
    readJson(resolve(DATA_DIR, "aic-exhibition-evidence.v2.json")),
    readJson(resolve(DATA_DIR, "artist-must-have-reference.v3.json")),
    readJson(resolve(DATA_DIR, "authoritative-artist-evidence.v3.json")),
    readJson(resolve(DATA_DIR, "mvp-artist-seed-manifest.v2.json")),
    readJson(resolve(DATA_DIR, "artist-independent-prominence-benchmark.v1.json")),
  ]);
  const heldOutExhibition = {
    japan: heldOutPool(apj, "art-platform-japan", 2018),
    north_america: heldOutPool(aic, "art-institute-chicago-exhibitions", 2018),
    europe: [],
  };
  const selectionPools = [removeHeldOut(apj, 2018), removeHeldOut(aic, 2018), moma];
  const preliminaryCandidates = mergeArtistEvidenceV3({ exhibitionPools: selectionPools, collectionEvidence: collections.artists, significanceEvidence: significanceEvidence.artists, mustHaveReference });
  const collectionBreadth = buildCollectionBreadthBenchmark(preliminaryCandidates);
  const independentFamous = prominenceBenchmark.artists;
  const benchmark = benchmarkSnapshot({ mustHaveReference, collectionBreadth, independentFamous, heldOutExhibition });
  const benchmarkInput = {
    mustHaveReference: mustHaveReference.artists,
    collectionBreadth,
    independentFamous,
    exhibition: heldOutExhibition,
    method: benchmark.independence,
  };
  const preliminary = buildArtistSeedManifestV3({
    exhibitionPools: selectionPools,
    collectionEvidence: collections.artists,
    significanceEvidence: significanceEvidence.artists,
    mustHaveReference,
    previousManifest,
    benchmarks: benchmarkInput,
    maxArtists: cli.maxArtists || Number(option("--max", ARTIST_SEED_V3_MAX)),
    acquiredQids: cli.acquiredQids,
    excludeQids: cli.excludeQids,
    cumulativeCoverage: cli.cumulativeCoverage,
    allowedQids,
  });
  const metadata = await wikidataMetadata(preliminary.artists.map((artist) => artist.qid));
  const sources = [
    { key: "art-platform-japan", rights: "Attribution required; committed subset only; no whole-database reproduction", snapshotChecksum: sha256(JSON.stringify(apj)), selectionBoundary: "pre-2018 QID-resolved exhibition evidence" },
    { key: "art-institute-chicago-exhibitions", rights: "CC0-1.0", snapshotChecksum: sha256(JSON.stringify(aic)), selectionBoundary: "pre-2018 QID-resolved exhibition evidence" },
    { key: "moma-exhibition-history", rights: "official open dataset", snapshotChecksum: sha256(JSON.stringify(moma)), selectionBoundary: "1929-1989 exhibition evidence" },
    { key: "official-museum-artist-records", rights: "URL-level factual evidence only; no copyrighted body text redistributed", snapshotChecksum: sha256(JSON.stringify(significanceEvidence)) },
    ...Object.entries(collections.generatedFrom).map(([key, value]) => ({ key, ...value })),
  ];
  const manifest = buildArtistSeedManifestV3({
    exhibitionPools: selectionPools,
    collectionEvidence: collections.artists,
    significanceEvidence: significanceEvidence.artists,
    mustHaveReference,
    previousManifest,
    benchmarks: benchmarkInput,
    wikidataMetadata: metadata,
    sources,
    maxArtists: cli.maxArtists || Number(option("--max", ARTIST_SEED_V3_MAX)),
    version: cli.version,
    acquiredQids: cli.acquiredQids,
    excludeQids: cli.excludeQids,
    cumulativeCoverage: cli.cumulativeCoverage,
    allowedQids,
  });
  const report = {
    schemaVersion: 1,
    manifest: { scope: manifest.scope, version: manifest.version, checksum: manifest.checksum, selected: manifest.counts.selected },
    comparison: manifest.quality.sizeComparison,
    workloadModel: {
      assumptions: {
        minutesPerMissingHeldOutArtist: [5, 10, 15],
        initialReviewRate: 0.067,
        acquisitionSecondsPerArtist: 0.754,
        basis: "6.7% synthetic identity review rate and 50-record Phase B.1 LOCAL batch duration (37.7 seconds). These are estimates, not Phase B.2 remote measurements.",
      },
      bySize: manifest.quality.sizeComparison.map((entry) => {
        const regions = [entry.exhibitionBenchmarks.japan, entry.exhibitionBenchmarks.north_america];
        const missingHeldOutArtists = regions.reduce((total, value) => total + Math.max(0, value.uniqueArtists - value.uniqueCovered), 0);
        return {
          requested: entry.requested,
          selected: entry.selected,
          missingHeldOutArtists,
          futureManualMinutes: Object.fromEntries([5, 10, 15].map((minutes) => [String(minutes), missingHeldOutArtists * minutes])),
          estimatedInitialReviewArtists: Math.round(entry.selected * 0.067),
          estimatedAcquisitionMinutes: Number(((entry.selected * 0.754) / 60).toFixed(1)),
        };
      }),
    },
    measurementBoundary: "Coverage is measured from deterministic committed snapshots. Processing time and review workload are explicitly modeled from prior LOCAL observations and must be recalibrated by Phase C STG canary.",
  };
  const writes = [writeJson(cli.output, manifest)];
  if (!cli.incremental) {
    if (flag("--refresh-collection-sources")) writes.push(writeJson(collectionOutput, collections));
    if (flag("--refresh-moma")) writes.push(writeJson(MOMA_OUTPUT, moma));
    writes.push(writeJson(benchmarkOutput, benchmark), writeJson(reportOutput, report));
  }
  await Promise.all(writes);
  console.log(JSON.stringify({ output: cli.output, selected: manifest.counts.selected, checksum: manifest.checksum, categories: manifest.counts.selectionCategories, reference: manifest.quality.mustHaveReference, benchmark: manifest.quality.independentFamous }));
}

await main();
