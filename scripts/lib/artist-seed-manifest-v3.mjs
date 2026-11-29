import { createHash } from "node:crypto";
import {
  exhibitionProjectKey,
  isScreeningOnlyEvidence,
} from "./artist-seed-manifest-v2.mjs";

export const ARTIST_SEED_V3_SCOPE = "mvp-museum-artist-foundation";
export const ARTIST_SEED_V3_VERSION = "2026-11-29.3";
export const ARTIST_SEED_V3_MAX = 5_000;
export const ARTIST_SEED_V3_CATEGORY_TARGETS = Object.freeze({
  must_have: 500,
  exhibition: 3_000,
  discovery: 1_500,
});

const CATEGORY_ORDER = ["must_have", "exhibition", "discovery"];
const REGION_ORDER = ["japan", "europe", "north_america"];

function clean(value) {
  return String(value || "").normalize("NFKC").trim();
}

function normalized(value) {
  return clean(value).toLowerCase().replace(/[\s・._'’"“”\-–—:：()（）\[\]!?！？]+/g, "");
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function evidenceKey(value) {
  return `${clean(value.source)}:${clean(value.sourceRecordId || value.url || value.title)}`;
}

function baseCandidate(qid) {
  return {
    qid,
    name: qid,
    nameEn: qid,
    identifiers: {},
    exhibitions: new Map(),
    collections: new Map(),
    significance: new Map(),
    mustHaveReference: null,
  };
}

function candidateFor(candidates, qid) {
  const candidate = candidates.get(qid) || baseCandidate(qid);
  candidates.set(qid, candidate);
  return candidate;
}

function mergeNames(candidate, value) {
  if (candidate.name === candidate.qid && clean(value.name)) candidate.name = clean(value.name);
  if (candidate.nameEn === candidate.qid && clean(value.nameEn)) candidate.nameEn = clean(value.nameEn);
  Object.assign(candidate.identifiers, value.identifiers || {});
}

export function mergeArtistEvidenceV3(input) {
  const candidates = new Map();
  for (const pool of input.exhibitionPools || []) {
    for (const row of pool.artists || []) {
      const qid = clean(row.qid);
      if (!/^Q\d+$/.test(qid)) continue;
      const candidate = candidateFor(candidates, qid);
      mergeNames(candidate, row);
      for (const raw of row.exhibitions || []) {
        if (!REGION_ORDER.includes(raw.region) || !clean(raw.sourceExhibitionId) || !clean(raw.title)) continue;
        if (raw.role && raw.role !== "Artist") continue;
        const evidence = {
          source: clean(pool.source),
          sourceExhibitionId: clean(raw.sourceExhibitionId),
          tourRootId: clean(raw.tourRootId) || null,
          title: clean(raw.title),
          year: clean(raw.year) || "unknown",
          museum: clean(raw.museum),
          region: raw.region,
          role: "Artist",
          url: clean(raw.url) || null,
          solo: raw.solo === true && Number(raw.documentedParticipantCount) === 1,
          documentedParticipantCount: Number.isInteger(Number(raw.documentedParticipantCount))
            ? Number(raw.documentedParticipantCount)
            : null,
        };
        if (isScreeningOnlyEvidence(evidence)) continue;
        const key = `${exhibitionProjectKey(evidence)}:${normalized(evidence.museum)}`;
        candidate.exhibitions.set(key, evidence);
      }
    }
  }
  for (const row of input.collectionEvidence || []) {
    const qid = clean(row.qid);
    if (!/^Q\d+$/.test(qid)) continue;
    const candidate = candidateFor(candidates, qid);
    mergeNames(candidate, row);
    for (const raw of row.collections || []) {
      if (!clean(raw.source) || !Number.isFinite(Number(raw.objectCount)) || Number(raw.objectCount) < 1) continue;
      const evidence = {
        source: clean(raw.source),
        sourceRecordId: clean(raw.sourceRecordId) || qid,
        museum: clean(raw.museum),
        objectCount: Math.floor(Number(raw.objectCount)),
        url: clean(raw.url) || null,
        license: clean(raw.license) || null,
        classificationCounts: raw.classificationCounts && typeof raw.classificationCounts === "object" ? raw.classificationCounts : {},
      };
      candidate.collections.set(evidenceKey(evidence), evidence);
    }
  }
  for (const row of input.significanceEvidence || []) {
    const qid = clean(row.qid);
    if (!/^Q\d+$/.test(qid)) continue;
    const candidate = candidateFor(candidates, qid);
    mergeNames(candidate, row);
    for (const raw of row.evidence || []) {
      if (!clean(raw.source) || !clean(raw.url)) continue;
      candidate.significance.set(evidenceKey(raw), {
        source: clean(raw.source),
        type: clean(raw.type) || "authoritative_artist_record",
        title: clean(raw.title) || null,
        url: clean(raw.url),
      });
    }
  }
  for (const reference of input.mustHaveReference?.artists || []) {
    const qid = clean(reference.qid);
    if (!/^Q\d+$/.test(qid)) continue;
    const candidate = candidateFor(candidates, qid);
    mergeNames(candidate, reference);
    candidate.mustHaveReference = { group: clean(reference.group) || "unspecified" };
  }
  return [...candidates.values()];
}

function candidateMetrics(candidate) {
  const exhibitionEvidence = [...candidate.exhibitions.values()];
  const collectionEvidence = [...candidate.collections.values()];
  const significanceEvidence = [...candidate.significance.values()];
  const projects = new Set(exhibitionEvidence.map(exhibitionProjectKey));
  const museums = new Set(exhibitionEvidence.map((item) => normalized(item.museum)).filter(Boolean));
  const exhibitionSources = new Set(exhibitionEvidence.map((item) => item.source));
  const collectionSources = new Set(collectionEvidence.map((item) => item.source));
  const regions = new Set(exhibitionEvidence.map((item) => item.region).filter((region) => REGION_ORDER.includes(region)));
  const collectionObjects = collectionEvidence.reduce((total, item) => total + item.objectCount, 0);
  const recent = exhibitionEvidence.filter((item) => Number(item.year) >= 2000).length;
  const retrospective = exhibitionEvidence.filter((item) => item.solo).length;
  return {
    exhibitionEvidence,
    collectionEvidence,
    significanceEvidence,
    projects,
    museums,
    exhibitionSources,
    collectionSources,
    regions,
    collectionObjects,
    recent,
    retrospective,
  };
}

export function selectionEligibility(candidate) {
  const value = candidateMetrics(candidate);
  const hasExactIdentity = /^Q\d+$/.test(candidate.qid);
  const authoritativeEvidence = value.collectionSources.size + value.significanceEvidence.length;
  const mustHave = hasExactIdentity && (
    value.collectionSources.size >= 2
    || value.collectionObjects >= 20
    || value.significanceEvidence.length >= 2
    || (candidate.mustHaveReference && authoritativeEvidence >= 1)
  );
  const exhibition = hasExactIdentity && value.projects.size >= 2;
  const discovery = hasExactIdentity && (value.projects.size >= 1 || value.collectionSources.size >= 1 || value.significanceEvidence.length >= 1);
  return {
    must_have: mustHave,
    exhibition,
    discovery,
    eligible: mustHave || exhibition || discovery,
  };
}

function scoreCandidate(candidate) {
  const value = candidateMetrics(candidate);
  const eligible = selectionEligibility(candidate);
  return (candidate.mustHaveReference && eligible.must_have ? 1_000_000 : 0)
    + (eligible.must_have ? 50_000 : 0)
    + Math.min(value.projects.size, 60) * 250
    + Math.min(value.museums.size, 30) * 100
    + Math.min(value.collectionObjects, 500) * 20
    + value.collectionSources.size * 2_000
    + value.significanceEvidence.length * 2_000
    + Math.min(value.recent, 30) * 50
    + Math.min(value.retrospective, 10) * 100
    + Math.max(0, value.exhibitionSources.size - 1) * 1_000
    + Math.max(0, value.regions.size - 1) * 1_500
    + (value.regions.has("japan") ? 1_000 : 0);
}

function compareCandidates(left, right) {
  return scoreCandidate(right) - scoreCandidate(left)
    || candidateMetrics(right).projects.size - candidateMetrics(left).projects.size
    || candidateMetrics(right).collectionObjects - candidateMetrics(left).collectionObjects
    || left.qid.localeCompare(right.qid, "en", { numeric: true });
}

function primaryCategory(candidate) {
  const eligible = selectionEligibility(candidate);
  return CATEGORY_ORDER.find((category) => eligible[category]) || null;
}

function categorySchedule(maximum, targets) {
  const schedule = [];
  const remaining = Object.fromEntries(CATEGORY_ORDER.map((category) => [category, Math.max(0, targets[category] || 0)]));
  while (schedule.length < maximum && Object.values(remaining).some(Boolean)) {
    for (const category of CATEGORY_ORDER) {
      const weight = Math.max(1, Math.round((targets[category] || 0) / 500));
      for (let count = 0; count < weight && remaining[category] > 0 && schedule.length < maximum; count += 1) {
        schedule.push(category);
        remaining[category] -= 1;
      }
    }
  }
  return schedule;
}

export function selectArtistSeedCandidatesV3(candidates, options = {}) {
  const maximum = Math.max(1, Math.min(ARTIST_SEED_V3_MAX, Math.floor(options.maxArtists || ARTIST_SEED_V3_MAX)));
  const excluded = new Set([...(options.acquiredQids || []), ...(options.excludeQids || [])]);
  const allowed = options.allowedQids ? new Set(options.allowedQids) : null;
  const requestedTargets = { ...ARTIST_SEED_V3_CATEGORY_TARGETS, ...(options.categoryTargets || {}) };
  const existingCategories = options.cumulativeCoverage?.categories || {};
  const categoryTargets = Object.fromEntries(CATEGORY_ORDER.map((category) => [
    category,
    Math.max(0, requestedTargets[category] - Number(existingCategories[category] || 0)),
  ]));
  const regionTargets = options.regionalCoverageTargets || {};
  const existingRegions = options.cumulativeCoverage?.regions || {};
  const regionalScore = (candidate) => {
    const regions = candidateMetrics(candidate).regions;
    return REGION_ORDER.reduce((total, region) => total + (
      regions.has(region) && Number(existingRegions[region] || 0) < Number(regionTargets[region] || 0) ? 25_000 : 0
    ), 0);
  };
  const compareForSelection = (left, right) => regionalScore(right) - regionalScore(left) || compareCandidates(left, right);
  const buckets = Object.fromEntries(CATEGORY_ORDER.map((category) => [category, []]));
  for (const candidate of candidates) {
    if ((allowed && !allowed.has(candidate.qid)) || excluded.has(candidate.qid) || !selectionEligibility(candidate).eligible) continue;
    buckets[primaryCategory(candidate)].push(candidate);
  }
  for (const category of CATEGORY_ORDER) buckets[category].sort(compareForSelection);
  const selected = [];
  const seen = new Set();
  const take = (category) => {
    while (buckets[category].length) {
      const candidate = buckets[category].shift();
      if (seen.has(candidate.qid)) continue;
      seen.add(candidate.qid);
      selected.push(candidate);
      return true;
    }
    return false;
  };
  for (const category of categorySchedule(maximum, categoryTargets)) {
    if (selected.length >= maximum) break;
    if (!take(category)) {
      const fallback = CATEGORY_ORDER.find((value) => buckets[value].length);
      if (fallback) take(fallback);
    }
  }
  const remainder = CATEGORY_ORDER.flatMap((category) => buckets[category]).sort(compareForSelection);
  for (const candidate of remainder) {
    if (selected.length >= maximum) break;
    if (!seen.has(candidate.qid)) {
      seen.add(candidate.qid);
      selected.push(candidate);
    }
  }
  return selected;
}

function toManifestArtist(candidate, rank, metadata = {}) {
  const value = candidateMetrics(candidate);
  const eligibility = selectionEligibility(candidate);
  const primarySelectionCategory = primaryCategory(candidate);
  const exhibitionEvidence = value.exhibitionEvidence.sort((left, right) =>
    String(left.year).localeCompare(String(right.year)) || left.title.localeCompare(right.title));
  const collectionEvidence = value.collectionEvidence.sort((left, right) => left.source.localeCompare(right.source));
  const significanceEvidence = value.significanceEvidence.sort((left, right) => left.source.localeCompare(right.source));
  const collectionClassifications = collectionEvidence.flatMap((item) => Object.entries(item.classificationCounts || {}))
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([classification]) => classification);
  const genres = [...new Set([...(metadata.fieldOfWork || []), ...(metadata.occupations || []), ...collectionClassifications].filter(Boolean))].slice(0, 12);
  return {
    rank,
    priorityScore: scoreCandidate(candidate),
    qid: candidate.qid,
    identityStatus: "qid_confirmed",
    identityResolutionMethod: "exact_authority_qid",
    name: metadata.nameJa || candidate.name,
    nameEn: metadata.nameEn || candidate.nameEn,
    primarySelectionCategory,
    selectionCategories: CATEGORY_ORDER.filter((category) => eligibility[category]),
    mustHaveReferenceGroup: candidate.mustHaveReference?.group || null,
    exhibitionRegions: [...value.regions].sort(),
    genres: genres.length ? genres : ["visual art (official museum evidence)"],
    verifiedExhibitionCount: value.projects.size,
    documentedMuseumCount: value.museums.size,
    documentedCollectionObjectCount: value.collectionObjects,
    soloOrRetrospective: exhibitionEvidence.some((item) => item.solo),
    exhibitions: exhibitionEvidence.map(({ source, sourceExhibitionId, tourRootId, title, year, museum, region, url, solo }) => ({
      source, sourceExhibitionId, tourRootId, title, year, museum, region, url, solo,
    })),
    collectionEvidence,
    significanceEvidence,
    evidenceUrls: [...new Set([
      ...exhibitionEvidence.map((item) => item.url),
      ...collectionEvidence.map((item) => item.url),
      ...significanceEvidence.map((item) => item.url),
    ].filter(Boolean))],
    selectionReasons: [
      candidate.mustHaveReference && eligibility.must_have ? "Human-approved important-Artist reference with independent official evidence" : null,
      eligibility.must_have ? `${value.collectionSources.size} official collection sources / ${value.collectionObjects} documented collection objects` : null,
      eligibility.exhibition ? `${value.projects.size} distinct documented exhibition projects` : null,
      eligibility.discovery && !eligibility.exhibition ? "official museum collection or single-exhibition discovery evidence" : null,
      value.regions.has("japan") ? "documented Japan exhibition evidence" : null,
    ].filter(Boolean),
    sources: [...new Set([
      ...exhibitionEvidence.map((item) => item.source),
      ...collectionEvidence.map((item) => item.source),
      ...significanceEvidence.map((item) => item.source),
    ])].sort(),
    identifiers: candidate.identifiers,
  };
}

function countBy(values) {
  const counts = {};
  for (const value of values) counts[value] = (counts[value] || 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])));
}

function prefixMetrics(artists, benchmarks = {}) {
  const selected = new Set(artists.map((artist) => artist.qid));
  const coverage = (items) => {
    const qids = asArray(items).map((item) => typeof item === "string" ? item : item.qid).filter(Boolean);
    const covered = qids.filter((qid) => selected.has(qid)).length;
    return { total: qids.length, covered, rate: qids.length ? Number((covered / qids.length).toFixed(4)) : null };
  };
  const exhibitionCoverage = (items, key) => {
    const rows = asArray(items).filter((item) => item?.qid);
    const uniqueQids = [...new Set(rows.map((item) => item.qid))];
    const uniqueCovered = uniqueQids.filter((qid) => selected.has(qid)).length;
    const occurrenceCovered = rows.filter((item) => selected.has(item.qid)).length;
    return {
      exhibitions: new Set(rows.map((item) => `${item.source}:${item.exhibitionId}`)).size,
      uniqueArtists: uniqueQids.length,
      uniqueCovered,
      uniqueRate: uniqueQids.length ? Number((uniqueCovered / uniqueQids.length).toFixed(4)) : null,
      occurrences: rows.length,
      occurrenceCovered,
      occurrenceRate: rows.length ? Number((occurrenceCovered / rows.length).toFixed(4)) : null,
      unresolvedArtists: benchmarks.unresolvedExhibitionArtists?.[key] ?? "unavailable from committed exact-QID snapshot",
      ambiguousArtists: benchmarks.ambiguousExhibitionArtists?.[key] ?? "unavailable from committed exact-QID snapshot",
    };
  };
  const regionalSets = Object.fromEntries(REGION_ORDER.map((region) => [region, new Set(artists.filter((artist) => artist.exhibitionRegions.includes(region)).map((artist) => artist.qid))]));
  const regionalOverlap = {};
  for (let left = 0; left < REGION_ORDER.length; left += 1) {
    for (let right = left + 1; right < REGION_ORDER.length; right += 1) {
      regionalOverlap[`${REGION_ORDER[left]}+${REGION_ORDER[right]}`] = [...regionalSets[REGION_ORDER[left]]].filter((qid) => regionalSets[REGION_ORDER[right]].has(qid)).length;
    }
  }
  return {
    selected: artists.length,
    categories: countBy(artists.map((artist) => artist.primarySelectionCategory)),
    regionalEvidence: Object.fromEntries(REGION_ORDER.map((region) => [region, artists.filter((artist) => artist.exhibitionRegions.includes(region)).length])),
    regionalOverlap,
    sourceCoverage: countBy(artists.flatMap((artist) => artist.sources)),
    genres: Object.fromEntries(Object.entries(countBy(artists.flatMap((artist) => artist.genres))).slice(0, 30)),
    exhibitionDecades: countBy(artists.flatMap((artist) => artist.exhibitions.map((item) => {
      const year = Number(item.year);
      return Number.isInteger(year) ? `${Math.floor(year / 10) * 10}s` : "unknown";
    }))),
    mustHaveReference: coverage(benchmarks.mustHaveReference),
    collectionBreadth: coverage(benchmarks.collectionBreadth),
    independentFamous: coverage(benchmarks.independentFamous),
    exhibitionBenchmarks: Object.fromEntries(Object.entries(benchmarks.exhibition || {}).map(([key, value]) => [key, exhibitionCoverage(value, key)])),
  };
}

export function buildArtistSeedManifestV3(input) {
  const candidates = mergeArtistEvidenceV3(input);
  const selected = selectArtistSeedCandidatesV3(candidates, input);
  const artists = selected.map((candidate, index) => toManifestArtist(candidate, index + 1, input.wikidataMetadata?.[candidate.qid] || {}));
  const previous = new Set(input.previousManifest?.artists?.map((artist) => artist.qid) || []);
  const current = new Set(artists.map((artist) => artist.qid));
  const sourceEligibleCandidates = {};
  for (const candidate of candidates.filter((value) => selectionEligibility(value).eligible)) {
    const sources = new Set([
      ...candidate.exhibitions.values(),
      ...candidate.collections.values(),
      ...candidate.significance.values(),
    ].map((item) => item.source));
    for (const source of sources) sourceEligibleCandidates[source] = (sourceEligibleCandidates[source] || 0) + 1;
  }
  const sizeComparison = [1_000, 3_000, 5_000]
    .filter((size) => size <= artists.length || size === ARTIST_SEED_V3_MAX)
    .map((size) => ({ requested: size, ...prefixMetrics(artists.slice(0, size), input.benchmarks) }));
  const payload = {
    schemaVersion: 3,
    scope: ARTIST_SEED_V3_SCOPE,
    version: input.version || ARTIST_SEED_V3_VERSION,
    criteria: {
      maxArtists: Math.min(input.maxArtists || ARTIST_SEED_V3_MAX, ARTIST_SEED_V3_MAX),
      exactIdentity: "Wikidata QID required; name and alias matching never auto-link",
      mustHave: "multiple official collection sources, >=20 official collection objects, multiple authoritative records, or approved reference plus official evidence",
      exhibition: ">=2 distinct eligible museum exhibition projects",
      discovery: ">=1 eligible museum exhibition or official museum collection/significance record",
      collectionVsExhibition: "kept as separate evidence types",
      screeningOnly: "excluded",
    },
    ranking: {
      deterministic: true,
      nestedPrefixes: [1_000, 3_000, 5_000],
      categoryTargets: { ...ARTIST_SEED_V3_CATEGORY_TARGETS, ...(input.categoryTargets || {}) },
      targetsAreQuotas: false,
      factors: ["important reference with official evidence", "official collection breadth", "distinct exhibitions", "museum breadth", "recent evidence", "Japan evidence"],
    },
    sources: input.sources || [],
    counts: {
      selected: artists.length,
      candidateUniverse: candidates.length,
      eligibleCandidates: candidates.filter((candidate) => selectionEligibility(candidate).eligible).length,
      sourceEligibleCandidates: Object.fromEntries(Object.entries(sourceEligibleCandidates).sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))),
      selectionCategories: countBy(artists.map((artist) => artist.primarySelectionCategory)),
      regionalEvidence: Object.fromEntries(REGION_ORDER.map((region) => [region, artists.filter((artist) => artist.exhibitionRegions.includes(region)).length])),
      v2Added: artists.filter((artist) => !previous.has(artist.qid)).length,
      v2Retained: artists.filter((artist) => previous.has(artist.qid)).length,
      v2Excluded: [...previous].filter((qid) => !current.has(qid)).length,
    },
    quality: {
      sizeComparison,
      mustHaveReference: prefixMetrics(artists, input.benchmarks).mustHaveReference,
      collectionBreadth: prefixMetrics(artists, input.benchmarks).collectionBreadth,
      independentFamous: prefixMetrics(artists, input.benchmarks).independentFamous,
      benchmarkMethod: input.benchmarks?.method || null,
    },
    incremental: {
      acquiredQidsExcluded: (input.acquiredQids || []).length,
      historicalManifestMembershipDoesNotImplyAcquired: true,
      cumulativeCoverageInput: input.cumulativeCoverage || null,
    },
    artists,
  };
  return { ...payload, checksum: createHash("sha256").update(JSON.stringify(payload)).digest("hex") };
}

export function evaluateArtistManifestV3(manifest, benchmarks) {
  return prefixMetrics(manifest.artists, benchmarks);
}
