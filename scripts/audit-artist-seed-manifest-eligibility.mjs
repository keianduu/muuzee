#!/usr/bin/env node
import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import {
  authorityIdCollisions,
  buildUnambiguousAuthorityMap,
  classifyArtistEligibility,
  classifyMetCreatorRole,
  summarizeEligibilityAudit,
} from "./lib/artist-eligibility-audit.mjs";

const USER_AGENT = "MuuzeeArtistEligibilityAudit/1.0 (+https://github.com/keianduu/muuzee)";
const MANIFEST = resolve("data/artist-acquisition/mvp-artist-seed-manifest.v3.json");
const OUTPUT = resolve("data/artist-acquisition/artist-eligibility-audit.v3.json");
const ALLOWED_OUTPUT = resolve("data/artist-acquisition/artist-eligibility-allowed-qids.v4.json");
const EXCLUSIONS_OUTPUT = resolve("data/artist-acquisition/artist-eligibility-exclusions.v4.json");
const MET = resolve("/tmp/muuzee-met-objects.csv");
const TATE_MAP = resolve("/tmp/muuzee-tate-qid-map.json");
const AUTHORITY_PROPERTIES = Object.freeze({ viaf: "P214", ulan: "P245", metConstituent: "P3634", tateArtist: "P2741", ngaConstituent: "P6379" });

function splitPipe(value) { return String(value || "").split("|").map((item) => item.trim()); }
function qid(value) { return String(value || "").match(/Q\d+/)?.[0] || null; }
function completeCsvRecord(value) {
  let quoted = false;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] !== '"') continue;
    if (quoted && value[index + 1] === '"') index += 1;
    else quoted = !quoted;
  }
  return !quoted;
}
function parseCsvRecord(record) {
  const values = []; let value = ""; let quoted = false;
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
async function* csvRows(path) {
  const input = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  let headers = null; let pending = "";
  for await (const line of input) {
    pending = pending ? `${pending}\n${line}` : line;
    if (!completeCsvRecord(pending)) continue;
    const values = parseCsvRecord(pending); pending = "";
    if (!headers) { headers = values; headers[0] = headers[0].replace(/^\uFEFF/, ""); continue; }
    yield Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
  }
  if (pending) throw new Error(`Incomplete CSV record in ${path}`);
}

async function fetchJson(url, attempt = 1) {
  const response = await fetch(url, { headers: { "user-agent": USER_AGENT, accept: "application/json" } });
  if ((response.status === 429 || response.status >= 500) && attempt < 6) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, attempt * 750));
    return fetchJson(url, attempt + 1);
  }
  if (!response.ok) throw new Error(`Wikidata request failed: ${response.status}`);
  return response.json();
}

async function fetchEntities(ids, entities, redirects) {
  for (let offset = 0; offset < ids.length; offset += 50) {
    const url = new URL("https://www.wikidata.org/w/api.php");
    const params = { action: "wbgetentities", ids: ids.slice(offset, offset + 50).join("|"), props: "labels|claims|info", languages: "ja|en", languagefallback: "1", redirects: "yes", format: "json", origin: "*" };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const payload = await fetchJson(url);
    Object.assign(entities, payload.entities || {});
    for (const row of payload.redirects || []) redirects.set(row.from, row.to);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 80));
  }
}

function entityIds(entity, property) {
  return (entity?.claims?.[property] || []).map((claim) => claim?.mainsnak?.datavalue?.value?.id).filter((value) => /^Q\d+$/.test(value));
}
function entityStrings(entity, property) {
  return (entity?.claims?.[property] || []).map((claim) => claim?.mainsnak?.datavalue?.value).filter((value) => typeof value === "string" && value);
}
function label(entities, id) { return entities[id]?.labels?.ja?.value || entities[id]?.labels?.en?.value || id; }

async function metRoles(targetQids) {
  const roles = new Map();
  for await (const row of csvRows(MET)) {
    const qids = splitPipe(row["Artist Wikidata URL"]);
    const values = splitPipe(row["Artist Role"]);
    for (let index = 0; index < qids.length; index += 1) {
      const artistQid = qid(qids[index]);
      if (!artistQid || !targetQids.has(artistQid)) continue;
      const role = values[index] || "";
      const key = `${role}\u0000${classifyMetCreatorRole(role)}`;
      const entries = roles.get(artistQid) || new Map();
      entries.set(key, (entries.get(key) || 0) + 1);
      roles.set(artistQid, entries);
    }
  }
  return new Map([...roles].map(([artistQid, entries]) => [artistQid, [...entries].map(([key, count]) => {
    const [role, classification] = key.split("\u0000");
    return { source: "met-open-access", role, classification, objectCount: count };
  })]));
}

async function main() {
  if (process.argv.includes("--reclassify")) {
    const existing = JSON.parse(await readFile(OUTPUT, "utf8"));
    existing.records = existing.records.map((record) => ({
      ...record,
      ...classifyArtistEligibility(record),
    }));
    existing.summary = summarizeEligibilityAudit(existing.records);
    await writeFile(OUTPUT, `${JSON.stringify(existing, null, 2)}\n`);
    await writeFile(ALLOWED_OUTPUT, `${JSON.stringify(existing.records.filter((record) => record.status === "eligible").map((record) => record.qid), null, 2)}\n`);
    await writeFile(EXCLUSIONS_OUTPUT, `${JSON.stringify({ schemaVersion: 1, sourceAudit: existing.auditedManifest, records: existing.records.filter((record) => record.status !== "eligible").map(({ qid: artistQid, name, status, reasonCode, reasons }) => ({ qid: artistQid, name, status, reasonCode, reasons })) }, null, 2)}\n`);
    console.log(JSON.stringify({ output: OUTPUT, summary: existing.summary, reclassified: true }));
    return;
  }
  const manifest = JSON.parse(await readFile(MANIFEST, "utf8"));
  const targetQids = new Set(manifest.artists.map((artist) => artist.qid));
  const [metRoleMap, tate] = await Promise.all([metRoles(targetQids), readFile(TATE_MAP, "utf8").then(JSON.parse)]);
  const tateMapping = buildUnambiguousAuthorityMap(tate.results?.bindings || [], (row) => String(row.external?.value || "").match(/-(\d+)$/)?.[1] || null);
  const entities = {}; const redirects = new Map();
  await fetchEntities([...targetQids], entities, redirects);
  const referenceIds = [...new Set(Object.values(entities).flatMap((entity) => [
    ...entityIds(entity, "P31"), ...entityIds(entity, "P106"), ...entityIds(entity, "P101"),
  ]))];
  await fetchEntities(referenceIds.filter((id) => !entities[id]), entities, redirects);

  const enriched = manifest.artists.map((artist) => {
    const canonicalQid = redirects.get(artist.qid) || artist.qid;
    const entity = entities[canonicalQid] || entities[artist.qid];
    const identifiers = { ...artist.identifiers };
    for (const [key, property] of Object.entries(AUTHORITY_PROPERTIES)) {
      const values = entityStrings(entity, property);
      if (values.length === 1) identifiers[key] = values[0];
    }
    return { artist, canonicalQid, entity, identifiers };
  });
  const collisions = authorityIdCollisions(enriched.map(({ artist, identifiers }) => ({ qid: artist.qid, identifiers })));
  const collisionByQid = new Map();
  for (const collision of collisions) for (const artistQid of collision.qids) {
    const values = collisionByQid.get(artistQid) || [];
    values.push(collision); collisionByQid.set(artistQid, values);
  }

  const records = enriched.map(({ artist, canonicalQid, entity, identifiers }) => {
    const sourceRoles = [...(metRoleMap.get(artist.qid) || [])];
    for (const evidence of artist.collectionEvidence || []) {
      if (evidence.source === "nga-open-data") sourceRoles.push({ source: evidence.source, role: "Artist", classification: "creator" });
      if (evidence.source === "tate-collection") {
        const externalId = identifiers.tateArtist;
        const ambiguous = externalId && tateMapping.ambiguous.has(String(externalId));
        sourceRoles.push({ source: evidence.source, role: ambiguous ? "Ambiguous authority mapping" : "Artist", classification: ambiguous ? "ambiguous" : "creator" });
      }
    }
    for (const evidence of artist.exhibitions || []) sourceRoles.push({ source: evidence.source, role: "Artist", classification: "creator" });
    for (const evidence of artist.significanceEvidence || []) sourceRoles.push({ source: evidence.source, role: "Authoritative artist record", classification: "creator" });
    const values = (property) => entityIds(entity, property).map((id) => ({ id, label: label(entities, id) }));
    const input = {
      qid: artist.qid,
      canonicalQid,
      missing: !entity || entity.missing === "",
      redirected: canonicalQid !== artist.qid,
      sourceRoles,
      instanceOf: values("P31"), occupations: values("P106"), fieldsOfWork: values("P101"),
      authorityCollisions: collisionByQid.get(artist.qid) || [],
    };
    return {
      rank: artist.rank, name: artist.name, primarySelectionCategory: artist.primarySelectionCategory,
      ...input, identifiers, ...classifyArtistEligibility(input),
    };
  });
  const output = {
    schemaVersion: 1,
    auditedManifest: { scope: manifest.scope, version: manifest.version, checksum: manifest.checksum, count: manifest.artists.length },
    method: {
      boundedBatchSize: 50,
      sourceRoleBoundary: "Met roles are audited from the pinned raw object snapshot; NGA/Tate/exhibition evidence requires explicit Artist/creator attribution.",
      wikidataRole: "P31/P106/P101 are supporting evidence; missing classification alone does not disqualify official creator evidence.",
      collectivePolicy: "Collectives/workshops are isolated for review because the current Master policy is unresolved.",
    },
    summary: summarizeEligibilityAudit(records),
    authorityCollisions: collisions,
    tateAmbiguousMappings: [...tateMapping.ambiguous].map(([externalId, qids]) => ({ externalId, qids })),
    records,
  };
  await writeFile(OUTPUT, `${JSON.stringify(output, null, 2)}\n`);
  await writeFile(ALLOWED_OUTPUT, `${JSON.stringify(records.filter((record) => record.status === "eligible").map((record) => record.qid), null, 2)}\n`);
  await writeFile(EXCLUSIONS_OUTPUT, `${JSON.stringify({ schemaVersion: 1, sourceAudit: output.auditedManifest, records: records.filter((record) => record.status !== "eligible").map(({ qid: artistQid, name, status, reasonCode, reasons }) => ({ qid: artistQid, name, status, reasonCode, reasons })) }, null, 2)}\n`);
  console.log(JSON.stringify({ output: OUTPUT, summary: output.summary, authorityCollisions: collisions.length, tateAmbiguousMappings: output.tateAmbiguousMappings.length }));
}

await main();
