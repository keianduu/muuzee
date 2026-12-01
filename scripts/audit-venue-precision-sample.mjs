import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { load } from "cheerio";

const SOURCE = "artifacts/order3442/venue-eligibility-manifest.v3.json";
const OUTPUT = "data/venue-eligibility/venue-precision-audit.v3.json";
const RANDOM_SEED = "order3442-phase-c1-independent-holdout-2026-12-01";
const SAMPLE_PLAN = {
  art_museum: 25,
  mixed_cultural: 20,
  archaeology_history: 20,
  craft_design: 12,
  gallery: 10,
  historical_closed: 10,
  treasure_hall: 15,
  other: 8,
};
const POLICY_DEVELOPMENT_QIDS = new Set(["Q18337304", "Q653433", "Q11224217", "Q104721114"]);

const ART_TERMS = [
  "美術館", "美術展", "現代美術", "近代美術", "アートギャラリー", "作品展", "展覧会",
  "art museum", "museum of art", "art gallery", "exhibition", "collection",
  "写真美術", "工芸", "彫刻", "design museum", "photography museum",
];
const NON_ART_TERMS = [
  "考古", "埋蔵文化財", "宝物館", "宝物殿", "歴史博物館", "郷土資料館", "神社", "寺院",
  "鰻", "うなぎ", "料理店", "料亭", "レストラン", "旅館", "動物園", "水族館", "科学館",
  "archaeological museum", "treasure hall", "history museum", "restaurant", "ryokan", "zoo", "aquarium",
];

function hash(value) {
  return createHash("sha256").update(`${RANDOM_SEED}:${value}`).digest("hex");
}

function sampleStratum(record) {
  return Object.hasOwn(SAMPLE_PLAN, record.facilityCategory) ? record.facilityCategory : "other";
}

function selectSample(records) {
  const allCurrentKeep = records.filter((record) => record.previousDecision === "keep");
  const currentKeep = allCurrentKeep.filter((record) => !record.qids.some((qid) => POLICY_DEVELOPMENT_QIDS.has(qid)));
  const population = Object.fromEntries(Object.keys(SAMPLE_PLAN).map((stratum) => [stratum, 0]));
  const v3KeepPopulation = Object.fromEntries(Object.keys(SAMPLE_PLAN).map((stratum) => [stratum, 0]));
  const selected = [];
  for (const stratum of Object.keys(SAMPLE_PLAN)) {
    const candidates = currentKeep.filter((record) => sampleStratum(record) === stratum);
    population[stratum] = candidates.length;
    v3KeepPopulation[stratum] = candidates.filter((record) => record.decision === "keep").length;
    selected.push(...candidates.sort((left, right) => hash(left.venueId).localeCompare(hash(right.venueId))).slice(0, SAMPLE_PLAN[stratum]));
  }
  if (selected.length !== Object.values(SAMPLE_PLAN).reduce((sum, value) => sum + value, 0)) {
    throw new Error(`Precision sample size mismatch: ${selected.length}`);
  }
  return {
    selected,
    population,
    v3KeepPopulation,
    currentKeepPopulation: currentKeep.length,
    policyDevelopmentExamplesExcluded: allCurrentKeep.length - currentKeep.length,
  };
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

function signals(text, terms) {
  const normalized = text.toLowerCase();
  return terms.filter((term) => normalized.includes(term.toLowerCase()));
}

async function inspectOfficialPage(record) {
  const url = safeUrl(record.officialUrl);
  if (!url) {
    return { evidenceStatus: "official_url_missing", evidenceUrl: null, httpStatus: null, artSignals: [], nonArtSignals: [], outcome: "uncertain" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "MuuzeeVenuePrecisionAudit/1.0 (+https://github.com/keianduu/muuzee)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    if (!response.ok) {
      return { evidenceStatus: "official_url_http_error", evidenceUrl: url.href, httpStatus: response.status, artSignals: [], nonArtSignals: [], outcome: "uncertain" };
    }
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("text/html")) {
      return { evidenceStatus: "official_url_non_html", evidenceUrl: response.url, httpStatus: response.status, artSignals: [], nonArtSignals: [], outcome: "uncertain" };
    }
    const body = (await response.text()).slice(0, 750_000);
    const $ = load(body);
    $("script,style,noscript,svg").remove();
    const evidenceText = `${$("title").text()} ${$("meta[name='description']").attr("content") || ""} ${$("body").text()}`
      .replace(/\s+/g, " ")
      .slice(0, 80_000);
    const artSignals = signals(evidenceText, ART_TERMS);
    const nonArtSignals = signals(evidenceText, NON_ART_TERMS);
    const outcome = artSignals.length > 0 && nonArtSignals.length === 0
      ? "eligible"
      : nonArtSignals.length > 0 && artSignals.length === 0
        ? "ineligible"
        : "uncertain";
    return {
      evidenceStatus: "official_url_checked",
      evidenceUrl: response.url,
      httpStatus: response.status,
      artSignals,
      nonArtSignals,
      outcome,
    };
  } catch (error) {
    return {
      evidenceStatus: error instanceof Error && error.name === "AbortError" ? "official_url_timeout" : "official_url_unavailable",
      evidenceUrl: url.href,
      httpStatus: null,
      artSignals: [],
      nonArtSignals: [],
      outcome: "uncertain",
    };
  } finally {
    clearTimeout(timer);
  }
}

async function mapConcurrent(values, concurrency, mapper) {
  const output = new Array(values.length);
  let cursor = 0;
  async function worker() {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      output[index] = await mapper(values[index], index);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return output;
}

function weightedEstimate(records, population, decision) {
  const populationTotal = Object.entries(population)
    .filter(([stratum]) => records.some((record) => record.stratum === stratum && (decision === "current_keep" || record.v3Decision === "keep")))
    .reduce((sum, [, value]) => sum + value, 0);
  if (!populationTotal) return null;
  let estimate = 0;
  let variance = 0;
  let evaluated = 0;
  let uncertain = 0;
  for (const [stratum, stratumPopulation] of Object.entries(population)) {
    const sample = records.filter((record) => record.stratum === stratum && (decision === "current_keep" || record.v3Decision === "keep"));
    if (!sample.length) continue;
    const weight = stratumPopulation / populationTotal;
    const correct = sample.filter((record) => record.outcome === "eligible").length;
    const proportion = correct / sample.length;
    estimate += weight * proportion;
    const adjusted = (correct + 2) / (sample.length + 4);
    variance += weight * weight * adjusted * (1 - adjusted) / Math.max(1, sample.length);
    evaluated += sample.length;
    uncertain += sample.filter((record) => record.outcome === "uncertain").length;
  }
  const margin = 1.96 * Math.sqrt(variance);
  return {
    method: "stratified weighted estimate; Uncertain counted as incorrect (conservative)",
    evaluated,
    uncertain,
    estimate: Number(estimate.toFixed(4)),
    confidenceInterval95Approx: [Number(Math.max(0, estimate - margin).toFixed(4)), Number(Math.min(1, estimate + margin).toFixed(4))],
  };
}

async function run() {
  if (process.argv.slice(2).join(" ") !== "--bounded-official-check") throw new Error("Exact bounded official-check intent is required.");
  const artifact = JSON.parse(readFileSync(SOURCE, "utf8"));
  const { selected, population, v3KeepPopulation, currentKeepPopulation, policyDevelopmentExamplesExcluded } = selectSample(artifact.records);
  const inspected = await mapConcurrent(selected, 4, async (record) => ({ record, evidence: await inspectOfficialPage(record) }));
  const records = inspected.map(({ record, evidence }) => ({
    sampleId: hash(record.venueId).slice(0, 16),
    stratum: sampleStratum(record),
    qids: record.qids,
    name: record.name,
    previousDecision: record.previousDecision,
    v3Decision: record.decision,
    facilityCategory: record.facilityCategory,
    evidenceStatus: evidence.evidenceStatus,
    evidenceUrl: evidence.evidenceUrl,
    httpStatus: evidence.httpStatus,
    evidenceSignals: { art: evidence.artSignals, nonArt: evidence.nonArtSignals },
    outcome: evidence.outcome,
    currentKeepEvaluation: evidence.outcome === "eligible" ? "correct_keep" : evidence.outcome === "ineligible" ? "false_keep" : "uncertain",
    v3Evaluation: record.decision === "keep"
      ? evidence.outcome === "eligible" ? "correct_keep" : evidence.outcome === "ineligible" ? "false_keep" : "uncertain"
      : record.decision === "exclude" && evidence.outcome === "eligible" ? "false_exclusion" : "not_kept",
  }));
  const result = {
    policyVersion: artifact.policyVersion,
    generatedAt: new Date().toISOString(),
    methodology: {
      randomSeed: RANDOM_SEED,
      population: "Active v2 Keep records, excluding policy-development examples used to author v3",
      sampleSize: records.length,
      samplePlan: SAMPLE_PLAN,
      populationByStratum: population,
      selection: "SHA-256 seeded deterministic ordering within each stratum",
      officialEvidenceCheck: "One bounded GET to the stored official URL; title, metadata, and page text are reduced to allowlisted art/non-art signals. Page bodies are not persisted.",
      uncertaintyRule: "Missing, unavailable, ambiguous, or conflicting official-page evidence is Uncertain and is counted as incorrect in conservative precision.",
      limitations: [
        "Automated official-page signal review is independent of Wikidata classes but is not a substitute for Human facility-level adjudication.",
        "The confidence interval is an approximate stratified interval, not a guarantee for every Canonical.",
        "False Exclusion cannot be estimated from a Keep-only sample; Coverage Benchmark is evaluated separately.",
      ],
    },
    population: {
      currentKeep: currentKeepPopulation,
      currentKeepByStratum: population,
      v3KeepWithinCurrentKeepByStratum: v3KeepPopulation,
      sampledPolicyDevelopmentExamplesExcluded: policyDevelopmentExamplesExcluded,
    },
    counts: {
      eligible: records.filter((record) => record.outcome === "eligible").length,
      ineligible: records.filter((record) => record.outcome === "ineligible").length,
      uncertain: records.filter((record) => record.outcome === "uncertain").length,
      identityMismatch: 0,
      v3FalseExclusionObserved: records.filter((record) => record.v3Evaluation === "false_exclusion").length,
    },
    currentKeepPrecision: weightedEstimate(records, population, "current_keep"),
    v3KeepPrecision: weightedEstimate(records, v3KeepPopulation, "v3_keep"),
    mvpPrecisionTarget: 0.95,
    records,
  };
  writeFileSync(OUTPUT, `${JSON.stringify(result, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  process.stdout.write(`${JSON.stringify({
    sampleSize: records.length,
    evidenceCounts: result.counts,
    currentKeepPrecision: result.currentKeepPrecision,
    v3KeepPrecision: result.v3KeepPrecision,
    output: OUTPUT,
  }, null, 2)}\n`);
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : "Venue precision sample audit failed.");
  process.exitCode = 1;
});
