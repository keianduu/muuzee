import { createHash } from "node:crypto";

export const ARTIST_SEED_V2_SCOPE = "mvp-museum-exhibition-artists";
export const ARTIST_SEED_V2_VERSION = "2026-11-29.2";
export const ARTIST_SEED_V2_MAX = 1_000;
export const ARTIST_SEED_V2_REGION_TARGET = 400;
export const ARTIST_SEED_V2_REGION_MINIMUM = 300;

const REGIONS = ["japan", "europe", "north_america"];

function text(value) {
  return String(value || "").normalize("NFKC").trim();
}

function normalized(value) {
  return text(value).toLowerCase().replace(/[\s・._'’"“”\-–—:：()（）\[\]!?！？]+/g, "");
}

function yearBucket(value) {
  const match = text(value).match(/(?:18|19|20)\d{2}/);
  return match?.[0] || "unknown";
}

export function exhibitionProjectKey(evidence) {
  if (text(evidence.tourRootId)) return `${evidence.source}:tour:${text(evidence.tourRootId)}`;
  const title = normalized(evidence.title);
  if (title) return `${evidence.region}:${title}:${yearBucket(evidence.year)}`;
  return `${evidence.source}:record:${text(evidence.sourceExhibitionId)}`;
}

function evidenceIdentity(evidence) {
  return `${exhibitionProjectKey(evidence)}:${normalized(evidence.museum)}`;
}

export function isScreeningOnlyEvidence(evidence) {
  return /(?:\bscreenings?\b|\bfilm\s+(?:program(?:me)?|series|festival)\b|映画上映|上映会|映画祭)/i.test(text(evidence.title));
}

export function mergeEvidencePools(pools) {
  const artists = new Map();
  for (const pool of pools) {
    for (const row of pool.artists || []) {
      if (!/^Q\d+$/.test(text(row.qid))) continue;
      const artist = artists.get(row.qid) || {
        qid: row.qid,
        name: row.name || row.nameEn || row.qid,
        nameEn: row.nameEn || row.name || row.qid,
        identifiers: {},
        evidence: new Map(),
      };
      artist.name = artist.name === artist.qid && row.name ? row.name : artist.name;
      artist.nameEn = artist.nameEn === artist.qid && row.nameEn ? row.nameEn : artist.nameEn;
      Object.assign(artist.identifiers, row.identifiers || {});
      for (const raw of row.exhibitions || []) {
        if (!REGIONS.includes(raw.region) || !text(raw.sourceExhibitionId) || !text(raw.title)) continue;
        if (raw.role && raw.role !== "Artist") continue;
        const evidence = {
          source: pool.source,
          sourceExhibitionId: text(raw.sourceExhibitionId),
          tourRootId: text(raw.tourRootId) || null,
          title: text(raw.title),
          year: yearBucket(raw.year),
          museum: text(raw.museum),
          region: raw.region,
          role: "Artist",
          url: text(raw.url) || null,
          solo: raw.solo === true && Number(raw.documentedParticipantCount) === 1,
          documentedParticipantCount: Number.isInteger(Number(raw.documentedParticipantCount))
            ? Number(raw.documentedParticipantCount)
            : null,
        };
        if (isScreeningOnlyEvidence(evidence)) continue;
        artist.evidence.set(evidenceIdentity(evidence), evidence);
      }
      artists.set(row.qid, artist);
    }
  }
  return [...artists.values()];
}

export function qualifyingArtist(candidate) {
  const projects = new Set([...candidate.evidence.values()].map(exhibitionProjectKey));
  const museums = new Set([...candidate.evidence.values()].map((item) => normalized(item.museum)).filter(Boolean));
  return projects.size >= 2 && (museums.size >= 2 || projects.size >= 2);
}

function metrics(candidate) {
  const evidence = [...candidate.evidence.values()];
  const projects = new Set(evidence.map(exhibitionProjectKey));
  const museums = new Set(evidence.map((item) => normalized(item.museum)).filter(Boolean));
  const sources = new Set(evidence.map((item) => item.source));
  const regions = new Set(evidence.map((item) => item.region));
  const recent = evidence.filter((item) => Number(item.year) >= 2000).length;
  return { evidence, projects, museums, sources, regions, recent };
}

function score(candidate) {
  const value = metrics(candidate);
  return Math.min(value.projects.size, 40) * 20
    + Math.min(value.museums.size, 20) * 12
    + Math.min(value.recent, 20) * 5
    + Math.max(0, value.sources.size - 1) * 80
    + Math.max(0, value.regions.size - 1) * 120
    + (value.regions.has("japan") ? 150 : 0);
}

function sorted(candidates) {
  return [...candidates].sort((left, right) => score(right) - score(left)
    || metrics(right).projects.size - metrics(left).projects.size
    || left.qid.localeCompare(right.qid, "en", { numeric: true }));
}

export function selectArtistSeedCandidatesV2(candidates, options = {}) {
  const maximum = Math.max(1, Math.min(ARTIST_SEED_V2_MAX, Math.floor(options.maxArtists || ARTIST_SEED_V2_MAX)));
  const regionTarget = Math.max(1, Math.min(maximum, Math.floor(options.regionTarget || ARTIST_SEED_V2_REGION_TARGET)));
  const regionMinimum = Math.min(regionTarget, Math.max(1, Math.floor(options.regionMinimum || ARTIST_SEED_V2_REGION_MINIMUM)));
  const eligible = sorted(candidates.filter(qualifyingArtist));
  const selected = new Map();
  const coverage = Object.fromEntries(REGIONS.map((region) => [region, 0]));
  const add = (candidate) => {
    if (selected.has(candidate.qid) || selected.size >= maximum) return false;
    selected.set(candidate.qid, candidate);
    for (const region of metrics(candidate).regions) coverage[region] += 1;
    return true;
  };

  // Japan is the approved first priority. The remaining regions use the same
  // evidence-led rule; these are coverage targets, never qualification waivers.
  for (const region of REGIONS) {
    for (const candidate of eligible) {
      if (coverage[region] >= regionMinimum || selected.size >= maximum) break;
      if (metrics(candidate).regions.has(region)) add(candidate);
    }
  }
  for (const region of REGIONS) {
    for (const candidate of eligible) {
      if (coverage[region] >= regionTarget || selected.size >= maximum) break;
      if (metrics(candidate).regions.has(region)) add(candidate);
    }
  }
  for (const candidate of eligible) add(candidate);
  return sorted([...selected.values()]).slice(0, maximum);
}

function decade(year) {
  const parsed = Number(year);
  return Number.isInteger(parsed) ? `${Math.floor(parsed / 10) * 10}s` : "unknown";
}

function toManifestArtist(candidate, rank, metadata = {}) {
  const value = metrics(candidate);
  const evidence = [...candidate.evidence.values()].sort((left, right) =>
    String(left.year).localeCompare(String(right.year)) || left.title.localeCompare(right.title),
  );
  const projects = new Set(evidence.map(exhibitionProjectKey));
  const genres = [...new Set([...(metadata.fieldOfWork || []), ...(metadata.occupations || [])].filter(Boolean))].slice(0, 12);
  return {
    rank,
    priorityScore: score(candidate),
    qid: candidate.qid,
    identityStatus: "qid_confirmed",
    name: metadata.nameJa || candidate.name,
    nameEn: metadata.nameEn || candidate.nameEn,
    exhibitionRegions: [...value.regions].sort(),
    genres: genres.length ? genres : ["visual art (museum exhibition evidence)"],
    verifiedExhibitionCount: projects.size,
    documentedMuseumCount: value.museums.size,
    soloOrRetrospective: evidence.some((item) => item.solo),
    museums: [...new Set(evidence.map((item) => item.museum).filter(Boolean))].sort(),
    exhibitions: evidence.map(({ source, sourceExhibitionId, tourRootId, title, year, museum, region, url, solo }) => ({
      source, sourceExhibitionId, tourRootId, title, year, museum, region, url, solo,
    })),
    evidenceUrls: [...new Set(evidence.map((item) => item.url).filter(Boolean))],
    selectionReasons: [
      `${projects.size} distinct documented exhibition projects`,
      `${value.museums.size} documented museums`,
      value.sources.size > 1 ? "independently documented by multiple approved sources" : null,
      value.regions.has("japan") ? "documented Japan exhibition evidence" : null,
      value.recent > 0 ? "includes post-2000 exhibition evidence" : null,
    ].filter(Boolean),
    identifiers: candidate.identifiers,
  };
}

export function buildArtistSeedManifestV2(input) {
  const selected = selectArtistSeedCandidatesV2(mergeEvidencePools(input.pools), input);
  const artists = selected.map((candidate, index) => toManifestArtist(candidate, index + 1, input.wikidataMetadata?.[candidate.qid] || {}));
  const previous = new Set(input.previousManifest?.artists?.map((artist) => artist.qid) || []);
  const current = new Set(artists.map((artist) => artist.qid));
  const countsBy = (values) => Object.fromEntries([...values].sort().map((value) => [value, artists.filter((artist) => artist.exhibitionRegions.includes(value)).length]));
  const sourceCoverage = Object.fromEntries(input.pools.map((pool) => [pool.source, artists.filter((artist) => artist.exhibitions.some((item) => item.source === pool.source)).length]));
  const regionSets = Object.fromEntries(REGIONS.map((region) => [region, new Set(artists.filter((artist) => artist.exhibitionRegions.includes(region)).map((artist) => artist.qid))]));
  const overlap = {};
  for (let left = 0; left < REGIONS.length; left += 1) {
    for (let right = left + 1; right < REGIONS.length; right += 1) {
      overlap[`${REGIONS[left]}+${REGIONS[right]}`] = [...regionSets[REGIONS[left]]].filter((qid) => regionSets[REGIONS[right]].has(qid)).length;
    }
  }
  const genreCounts = {};
  const decadeCounts = {};
  for (const artist of artists) {
    for (const genre of artist.genres) genreCounts[genre] = (genreCounts[genre] || 0) + 1;
    for (const value of new Set(artist.exhibitions.map((item) => decade(item.year)))) decadeCounts[value] = (decadeCounts[value] || 0) + 1;
  }
  const payload = {
    schemaVersion: 2,
    scope: ARTIST_SEED_V2_SCOPE,
    version: input.version || ARTIST_SEED_V2_VERSION,
    criteria: {
      minimumDistinctExhibitionProjects: 2,
      participantRole: "Artist only",
      qidResolution: "exact source authority identifier only; no name/alias matching",
      activityRegionBasis: "documented exhibition venue; nationality is not used",
      tourDeduplication: "explicit tour root, otherwise conservative normalized title + year across sources",
      soloEvidence: "full documented participant count equals one or explicit source metadata",
      maxArtists: Math.min(input.maxArtists || ARTIST_SEED_V2_MAX, ARTIST_SEED_V2_MAX),
    },
    ranking: {
      deterministic: true,
      japanPriority: true,
      regionalCoverageTarget: input.regionTarget || ARTIST_SEED_V2_REGION_TARGET,
      regionalCoverageMinimum: input.regionMinimum || ARTIST_SEED_V2_REGION_MINIMUM,
      regionalCoverageIsQuota: false,
      factors: ["distinct projects", "distinct museums", "multiple sources", "multiple regions", "post-2000 evidence", "Japan evidence"],
    },
    sources: input.sources,
    counts: {
      selected: artists.length,
      identityConfirmed: artists.length,
      identityReview: 0,
      regionalEvidence: countsBy(REGIONS),
      regionalOverlap: overlap,
      sourceCoverage,
      v1Added: artists.filter((artist) => !previous.has(artist.qid)).length,
      v1Retained: artists.filter((artist) => previous.has(artist.qid)).length,
      v1Excluded: [...previous].filter((qid) => !current.has(qid)).length,
    },
    composition: {
      genres: Object.fromEntries(Object.entries(genreCounts).sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])).slice(0, 50)),
      exhibitionDecades: Object.fromEntries(Object.entries(decadeCounts).sort()),
      representativeArtists: artists.slice(0, 20).map((artist) => ({ qid: artist.qid, name: artist.name, regions: artist.exhibitionRegions })),
    },
    artists,
  };
  return { ...payload, checksum: createHash("sha256").update(JSON.stringify(payload)).digest("hex") };
}
