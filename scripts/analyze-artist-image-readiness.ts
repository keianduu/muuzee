#!/usr/bin/env -S npx vite-node
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import { discoverPriorityArtistImageCandidate } from "../src/lib/wikidata/artist-image-discovery";
import type { WikidataArtist } from "../src/lib/wikidata/artist-types";
import { APPROVED_ARTIST_PRODUCTION_REF, ARTIST_MANIFEST_V4, artistManifestChecksum } from "./lib/artist-acquisition-target";

type SourceRow = { external_id: string; raw_payload: { normalized?: WikidataArtist } | null };
type Stratum = "p18" | "wikipedia_without_p18" | "commons_only" | "no_hint";

if (!process.argv.includes("--prod")) throw new Error("Readiness analysis requires the explicit --prod read-only target.");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
if (process.env.MUUZEE_PROD_PROJECT_REF !== APPROVED_ARTIST_PRODUCTION_REF
  || url !== `https://${APPROVED_ARTIST_PRODUCTION_REF}.supabase.co`
  || !key) throw new Error("Readiness analysis is not bound to the approved Production project.");

const manifest = JSON.parse(await readFile("data/artist-acquisition/mvp-artist-seed-manifest.v4.json", "utf8")) as {
  scope: string; version: string; checksum: string; artists: Array<{ rank: number; qid: string }>;
};
if (manifest.scope !== ARTIST_MANIFEST_V4.scope
  || manifest.version !== ARTIST_MANIFEST_V4.version
  || manifest.checksum !== ARTIST_MANIFEST_V4.checksum
  || artistManifestChecksum(manifest) !== ARTIST_MANIFEST_V4.checksum
  || manifest.artists.length !== ARTIST_MANIFEST_V4.count) {
  throw new Error("Readiness analysis requires exact immutable Manifest v4.");
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: wikidata, error: sourceError } = await db.from("data_sources").select("id").eq("key", "wikidata").single();
if (sourceError || !wikidata) throw new Error(`Wikidata source lookup failed: ${sourceError?.message || "missing"}`);
const qids = manifest.artists.map((item) => item.qid);
const rows: SourceRow[] = [];
for (let offset = 0; offset < qids.length; offset += 50) {
  const { data, error } = await db.from("source_records")
    .select("external_id,raw_payload")
    .eq("data_source_id", wikidata.id)
    .not("artist_id", "is", null)
    .in("external_id", qids.slice(offset, offset + 50));
  if (error) throw new Error(`Artist source sample lookup failed: ${error.message}`);
  rows.push(...(data as SourceRow[]));
}

function stratum(artist: WikidataArtist): Stratum {
  if (artist.imageFileTitle) return "p18";
  if (artist.wikipediaArticleTitle && artist.wikipediaLanguage) return "wikipedia_without_p18";
  if (artist.commonsCategory) return "commons_only";
  return "no_hint";
}
const normalized = rows.flatMap((row) => row.raw_payload?.normalized ? [row.raw_payload.normalized] : []);
if (normalized.length !== 4_548 || new Set(normalized.map((artist) => artist.qid)).size !== normalized.length) {
  throw new Error("Production processed Artist source baseline changed from the approved 4,548-row boundary.");
}
const groups = new Map<Stratum, WikidataArtist[]>();
for (const key of ["p18", "wikipedia_without_p18", "commons_only", "no_hint"] as Stratum[]) groups.set(key, []);
for (const artist of normalized) groups.get(stratum(artist))?.push(artist);
for (const artists of groups.values()) artists.sort((a, b) => createHash("sha256").update(a.qid).digest("hex").localeCompare(createHash("sha256").update(b.qid).digest("hex")));
const requested: Record<Stratum, number> = { p18: 12, wikipedia_without_p18: 12, commons_only: 6, no_hint: 5 };
const sample = (["p18", "wikipedia_without_p18", "commons_only", "no_hint"] as Stratum[])
  .flatMap((key) => (groups.get(key) || []).slice(0, requested[key]).map((artist) => ({ artist, stratum: key })));

const aggregate = {
  sampleSize: sample.length, candidateFound: 0, noCandidate: 0, transientFailure: 0,
  p18Candidate: 0, wikipediaCandidate: 0, commonsCandidate: 0, fallbackCandidateWithoutP18: 0,
  providerRequests: 0, providerResponseBytes: 0, durationMs: 0,
  authorPresent: 0, licenseNamePresent: 0, licenseUrlPresent: 0, sourceUrlPresent: 0,
};
const perStratum = Object.fromEntries([...groups].map(([key, artists]) => [key, {
  population: artists.length, sample: 0, candidateFound: 0, noCandidate: 0, transientFailure: 0,
  providerRequests: 0, durationMs: 0,
}])) as Record<Stratum, { population: number; sample: number; candidateFound: number; noCandidate: number; transientFailure: number; providerRequests: number; durationMs: number }>;

let cursor = 0;
await Promise.all(Array.from({ length: 3 }, async () => {
  while (cursor < sample.length) {
    const item = sample[cursor++];
    const started = performance.now();
    perStratum[item.stratum].sample += 1;
    try {
      const result = await discoverPriorityArtistImageCandidate(item.artist);
      const durationMs = Math.round(performance.now() - started);
      aggregate.durationMs += durationMs;
      aggregate.providerRequests += result.providerRequests;
      aggregate.providerResponseBytes += result.providerResponseBytes;
      perStratum[item.stratum].durationMs += durationMs;
      perStratum[item.stratum].providerRequests += result.providerRequests;
      const candidate = result.candidates[0];
      if (!candidate) {
        aggregate.noCandidate += 1;
        perStratum[item.stratum].noCandidate += 1;
        continue;
      }
      aggregate.candidateFound += 1;
      perStratum[item.stratum].candidateFound += 1;
      if (candidate.discoverySource === "wikidata_p18") aggregate.p18Candidate += 1;
      if (candidate.discoverySource === "wikipedia_article") aggregate.wikipediaCandidate += 1;
      if (candidate.discoverySource === "commons_category") aggregate.commonsCandidate += 1;
      if (!item.artist.imageFileTitle && candidate.discoverySource !== "wikidata_p18") aggregate.fallbackCandidateWithoutP18 += 1;
      aggregate.authorPresent += Number(Boolean(candidate.metadata.author));
      aggregate.licenseNamePresent += Number(Boolean(candidate.metadata.licenseShortName));
      aggregate.licenseUrlPresent += Number(Boolean(candidate.metadata.licenseUrl));
      aggregate.sourceUrlPresent += Number(Boolean(candidate.metadata.sourceUrl));
    } catch {
      const durationMs = Math.round(performance.now() - started);
      aggregate.durationMs += durationMs;
      aggregate.transientFailure += 1;
      perStratum[item.stratum].durationMs += durationMs;
      perStratum[item.stratum].transientFailure += 1;
    }
  }
}));

console.log(JSON.stringify({
  target: "approved-production-read-only",
  manifestVersion: manifest.version,
  manifestChecksum: manifest.checksum,
  processedArtistSources: normalized.length,
  population: Object.fromEntries([...groups].map(([key, artists]) => [key, artists.length])),
  samplePlan: requested,
  aggregate,
  perStratum,
}));
