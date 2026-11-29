#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  ARTIST_SEED_V2_MAX,
  ARTIST_SEED_V2_VERSION,
  buildArtistSeedManifestV2,
} from "./lib/artist-seed-manifest-v2.mjs";
import { buildMomaArtistCandidates, parseCsv } from "./lib/artist-seed-manifest.mjs";

const DATA_DIR = resolve("data/artist-acquisition");
const OUTPUT = resolve(DATA_DIR, "mvp-artist-seed-manifest.v2.json");
const SNAPSHOTS = {
  japan: resolve(DATA_DIR, "apj-exhibition-evidence.v2.json"),
  europe: resolve(DATA_DIR, "sikart-exhibition-evidence.v2.json"),
  northAmerica: resolve(DATA_DIR, "aic-exhibition-evidence.v2.json"),
};
const MOMA_URL = "https://raw.githubusercontent.com/MuseumofModernArt/exhibitions/5e1ce97416613068832255bdc4ddccc0fec7c508/MoMAExhibitions1929to1989.csv";
const APJ_URL = "https://api.artplatform.go.jp/graphql";
const AIC_URL = "https://api.artic.edu/api/v1";
const WDQS_URL = "https://query.wikidata.org/sparql";
const USER_AGENT = "MuuzeeArtistSeedManifest/2.0 (+https://github.com/keianduu/muuzee)";

function flag(name) { return process.argv.includes(name); }
function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}
function sha256(value) { return createHash("sha256").update(value).digest("hex"); }
function sleep(ms) { return new Promise((resolvePromise) => setTimeout(resolvePromise, ms)); }
function qid(value) { return /^Q\d+$/.test(String(value || "").trim()) ? String(value).trim() : null; }
function year(value) {
  const text = String(value || "");
  const full = text.match(/(?:18|19|20)\d{2}/)?.[0];
  if (full) return full;
  const short = text.match(/(?:^|[.\/\-])(\d{2})(?:$|\s)/)?.[1];
  if (!short) return null;
  return String(Number(short) <= 30 ? 2000 + Number(short) : 1900 + Number(short));
}

async function fetchJson(url, init) {
  const response = await fetch(url, { ...init, headers: { "user-agent": USER_AGENT, ...(init?.headers || {}) } });
  if (!response.ok) throw new Error(`Source request failed (${response.status}) for ${url}`);
  return response.json();
}

async function fetchBuffer(url) {
  const response = await fetch(url, { headers: { "user-agent": USER_AGENT } });
  if (!response.ok) throw new Error(`Source request failed (${response.status}) for ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

async function graphql(query, variables) {
  const body = await fetchJson(APJ_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (body.errors?.length) throw new Error(`APJ GraphQL response failed: ${body.errors[0]?.message || "unknown error"}`);
  return body.data;
}

async function sparqlMap(property) {
  const url = new URL(WDQS_URL);
  url.searchParams.set("query", `SELECT ?item ?external WHERE { ?item wdt:${property} ?external. }`);
  url.searchParams.set("format", "json");
  const body = await fetchJson(url);
  return new Map((body.results?.bindings || []).map((row) => [
    String(row.external?.value || ""),
    String(row.item?.value || "").match(/Q\d+$/)?.[0],
  ]).filter(([, value]) => value));
}

function compactPool(source, artists, metadata) {
  return {
    schemaVersion: 2,
    source,
    metadata,
    artists: [...artists.values()]
      .map((artist) => ({ ...artist, exhibitions: [...artist.exhibitions.values()] }))
      .filter((artist) => artist.exhibitions.length >= 2)
      .sort((left, right) => left.qid.localeCompare(right.qid, "en", { numeric: true })),
  };
}

function addEvidence(artists, identity, exhibition) {
  if (!identity?.qid) return;
  const artist = artists.get(identity.qid) || {
    qid: identity.qid,
    name: identity.name || identity.nameEn || identity.qid,
    nameEn: identity.nameEn || identity.name || identity.qid,
    identifiers: identity.identifiers || {},
    exhibitions: new Map(),
  };
  Object.assign(artist.identifiers, identity.identifiers || {});
  const key = `${exhibition.tourRootId || exhibition.sourceExhibitionId}:${exhibition.museum}`;
  artist.exhibitions.set(key, exhibition);
  artists.set(identity.qid, artist);
}

const APJ_ARTISTS = `query SearchArtists($limit:Int,$from:Int){searchArtists(keyword:"",limit:$limit,from:$from){items{id name{ja en} authority{wikiID}} total}}`;
const APJ_EXHIBITIONS = `query SearchExhibitions($limit:Int,$from:Int){searchExhibitions(filter:{},limit:$limit,from:$from){items{id venue{ja en} venueLocale{ja en} title{ja en} tourStartExhibitionID artistClassification{artists{artistID}} period{ja en}} total}}`;

function isJapan(locale) {
  const value = `${locale?.ja || ""} ${locale?.en || ""}`;
  return /日本|都|道|府|県|Japan/i.test(value);
}

async function refreshApj() {
  const identities = new Map();
  for (let from = 0; ; from += 500) {
    const data = await graphql(APJ_ARTISTS, { limit: 500, from });
    for (const item of data.searchArtists?.items || []) {
      const wiki = qid(item.authority?.wikiID);
      if (wiki) identities.set(item.id, { qid: wiki, name: item.name?.ja, nameEn: item.name?.en, identifiers: { apj: item.id } });
    }
    if (from + 500 >= Number(data.searchArtists?.total || 0)) break;
    await sleep(80);
  }
  const artists = new Map();
  let total = 0;
  for (let from = 0; ; from += 500) {
    const data = await graphql(APJ_EXHIBITIONS, { limit: 500, from });
    total = Number(data.searchExhibitions?.total || 0);
    for (const item of data.searchExhibitions?.items || []) {
      if (!isJapan(item.venueLocale)) continue;
      const participantIds = [...new Set((item.artistClassification || []).flatMap((group) => group.artists || []).map((artist) => artist.artistID).filter(Boolean))];
      for (const artistId of participantIds) addEvidence(artists, identities.get(artistId), {
        sourceExhibitionId: item.id,
        tourRootId: item.tourStartExhibitionID || item.id,
        title: item.title?.ja || item.title?.en,
        year: year(item.period?.ja || item.period?.en),
        museum: item.venue?.ja || item.venue?.en,
        region: "japan",
        role: "Artist",
        url: `https://artplatform.go.jp/ja/exhibitions/${item.id}`,
        solo: participantIds.length === 1,
        documentedParticipantCount: participantIds.length,
      });
    }
    if (from + 500 >= total) break;
    await sleep(80);
  }
  return compactPool("art-platform-japan", artists, {
    sourceUrl: "https://artplatform.go.jp/ja/exhibitions",
    queryBoundary: "All APJ exhibitions located in Japan; exact APJ authority wikiID required",
    exhibitionRecords: total,
    qidMappedArtists: identities.size,
  });
}

function parseDelimited(textValue, delimiter = ";") {
  const rows = [];
  let row = [], value = "", quoted = false;
  for (let index = 0; index < textValue.length; index += 1) {
    const character = textValue[index];
    if (quoted) {
      if (character === '"' && textValue[index + 1] === '"') { value += '"'; index += 1; }
      else if (character === '"') quoted = false;
      else value += character;
    } else if (character === '"') quoted = true;
    else if (character === delimiter) { row.push(value); value = ""; }
    else if (character === "\n") { row.push(value.replace(/\r$/, "")); rows.push(row); row = []; value = ""; }
    else value += character;
  }
  if (value || row.length) { row.push(value.replace(/\r$/, "")); rows.push(row); }
  const [headers, ...records] = rows;
  if (headers?.[0]) headers[0] = headers[0].replace(/^\uFEFF/, "");
  return records.filter((record) => record.some(Boolean)).map((record) => Object.fromEntries(headers.map((header, index) => [header, record[index] ?? ""])));
}

async function refreshSikart() {
  const csvPath = option("--sikart-csv", null);
  if (!csvPath) throw new Error("--refresh-sources requires --sikart-csv with the official SIKART exhibition CSV");
  const buffer = await readFile(resolve(csvPath));
  const rows = parseDelimited(buffer.toString("utf8"));
  const mappingPath = option("--sikart-qid-map", null);
  let idToQid;
  if (mappingPath) {
    const body = JSON.parse(await readFile(resolve(mappingPath), "utf8"));
    idToQid = new Map((body.results?.bindings || []).map((row) => [row.sikart?.value, row.item?.value?.match(/Q\d+$/)?.[0]]).filter(([, value]) => value));
  } else idToQid = await sparqlMap("P781");
  const artists = new Map();
  for (const row of rows) {
    const ids = String(row.ARTIST_IDS || "").split(",").map((value) => value.trim()).filter(Boolean);
    const names = String(row.ARTIST_NAMES || "").split("|").map((value) => value.trim());
    for (let index = 0; index < ids.length; index += 1) {
      const external = ids[index];
      addEvidence(artists, { qid: idToQid.get(external), name: names[index], nameEn: names[index], identifiers: { sikart: external } }, {
        sourceExhibitionId: row.EXHIBITION_ID,
        tourRootId: null,
        title: row.EXHIBITION_TITLE,
        year: year(row.STARTING_DATE || row.ENDING_DATE),
        museum: row.INSTITUTION_NAME,
        region: "europe",
        role: "Artist",
        url: row.SIKART_LINK,
        solo: ids.length === 1,
        documentedParticipantCount: ids.length,
      });
    }
  }
  return compactPool("sikart-exhibition-history", artists, {
    sourceUrl: "https://www.sikart.ch/",
    datasetSha256: sha256(buffer),
    queryBoundary: "SIKART 1945-2020 exhibition rows; exact Wikidata P781 identifier required",
    exhibitionRecords: rows.length,
    qidMappings: idToQid.size,
  });
}

async function refreshAic() {
  const mappingPath = option("--aic-qid-map", null);
  let idToQid;
  if (mappingPath) {
    const body = JSON.parse(await readFile(resolve(mappingPath), "utf8"));
    idToQid = new Map((body.results?.bindings || []).map((row) => [row.external?.value, row.item?.value?.match(/Q\d+$/)?.[0]]).filter(([, value]) => value));
  } else idToQid = await sparqlMap("P6295");
  const artists = new Map();
  let total = 0;
  for (let page = 1; ; page += 1) {
    const url = new URL(`${AIC_URL}/exhibitions`);
    url.searchParams.set("limit", "100");
    url.searchParams.set("page", String(page));
    url.searchParams.set("fields", "id,title,aic_start_at,aic_end_at,artist_ids,web_url");
    const body = await fetchJson(url);
    total = Number(body.pagination?.total || 0);
    for (const item of body.data || []) {
      const ids = [...new Set(item.artist_ids || [])];
      for (const artistId of ids) addEvidence(artists, { qid: idToQid.get(String(artistId)), identifiers: { artic: String(artistId) } }, {
        sourceExhibitionId: String(item.id),
        tourRootId: null,
        title: item.title,
        year: year(item.aic_start_at || item.aic_end_at),
        museum: "Art Institute of Chicago",
        region: "north_america",
        role: "Artist",
        url: item.web_url || `https://www.artic.edu/exhibitions/${item.id}`,
        solo: ids.length === 1,
        documentedParticipantCount: ids.length,
      });
    }
    if (page >= Number(body.pagination?.total_pages || 0)) break;
    await sleep(80);
  }
  return compactPool("art-institute-chicago-exhibitions", artists, {
    sourceUrl: "https://api.artic.edu/api/v1/exhibitions",
    license: "CC0-1.0",
    queryBoundary: "AIC exhibition artist_ids; exact Wikidata P6295 identifier required",
    exhibitionRecords: total,
    qidMappings: idToQid.size,
  });
}

async function momaPool() {
  const buffer = await fetchBuffer(MOMA_URL);
  const rows = parseCsv(new TextDecoder("windows-1252").decode(buffer));
  const candidates = buildMomaArtistCandidates(rows);
  return {
    schemaVersion: 2,
    source: "moma-exhibition-history",
    metadata: { sourceUrl: MOMA_URL, datasetSha256: sha256(buffer), queryBoundary: "MoMA 1929-1989 Artist-role rows with exact Wikidata ID" },
    artists: candidates.map((candidate) => ({
      qid: candidate.qid,
      name: candidate.name,
      nameEn: candidate.nameEn,
      identifiers: { viaf: candidate.viafId, ulan: candidate.ulanId },
      exhibitions: [...candidate.evidence.values()],
    })),
  };
}

async function readJson(path) { return JSON.parse(await readFile(path, "utf8")); }

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

function entityIds(entity, property) {
  return (entity?.claims?.[property] || []).map((claim) => claim?.mainsnak?.datavalue?.value?.id).filter((value) => /^Q\d+$/.test(value));
}

async function wikidataMetadata(qids) {
  const entities = {};
  const fetchEntities = async (ids) => {
    for (let offset = 0; offset < ids.length; offset += 50) {
      const url = new URL("https://www.wikidata.org/w/api.php");
      Object.entries({ action: "wbgetentities", ids: ids.slice(offset, offset + 50).join("|"), props: "labels|claims", languages: "ja|en", languagefallback: "1", format: "json", origin: "*" }).forEach(([key, value]) => url.searchParams.set(key, value));
      Object.assign(entities, (await fetchJson(url)).entities || {});
      await sleep(80);
    }
  };
  await fetchEntities(qids);
  const referenceIds = [...new Set(qids.flatMap((value) => [...entityIds(entities[value], "P106"), ...entityIds(entities[value], "P101")]))];
  await fetchEntities(referenceIds);
  return Object.fromEntries(qids.map((value) => {
    const entity = entities[value];
    const labels = (property) => entityIds(entity, property).map((id) => entities[id]?.labels?.ja?.value || entities[id]?.labels?.en?.value).filter(Boolean);
    return [value, { nameJa: entity?.labels?.ja?.value || null, nameEn: entity?.labels?.en?.value || null, occupations: labels("P106"), fieldOfWork: labels("P101") }];
  }));
}

async function main() {
  if (flag("--refresh-sources")) {
    const [japan, europe, northAmerica] = await Promise.all([refreshApj(), refreshSikart(), refreshAic()]);
    await Promise.all([writeJson(SNAPSHOTS.japan, japan), writeJson(SNAPSHOTS.europe, europe), writeJson(SNAPSHOTS.northAmerica, northAmerica)]);
  }
  const [japan, europe, northAmerica, moma, previousManifest] = await Promise.all([
    readJson(SNAPSHOTS.japan), readJson(SNAPSHOTS.europe), readJson(SNAPSHOTS.northAmerica), momaPool(),
    readJson(resolve(DATA_DIR, "mvp-artist-seed-manifest.v1.json")),
  ]);
  const pools = [japan, europe, northAmerica, moma];
  const preliminary = buildArtistSeedManifestV2({ pools, previousManifest, wikidataMetadata: {}, maxArtists: Number(option("--max", ARTIST_SEED_V2_MAX)) });
  const metadata = await wikidataMetadata(preliminary.artists.map((artist) => artist.qid));
  const sources = pools.map((pool) => ({ key: pool.source, ...pool.metadata, snapshotChecksum: sha256(JSON.stringify(pool)) }));
  const manifest = buildArtistSeedManifestV2({ pools, sources, previousManifest, wikidataMetadata: metadata, maxArtists: Number(option("--max", ARTIST_SEED_V2_MAX)), version: ARTIST_SEED_V2_VERSION });
  await writeJson(OUTPUT, manifest);
  console.log(JSON.stringify({ path: OUTPUT, selected: manifest.counts.selected, checksum: manifest.checksum, counts: manifest.counts }));
}

await main();
