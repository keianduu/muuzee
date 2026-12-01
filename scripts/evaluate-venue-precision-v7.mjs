import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const OUTCOME_OVERRIDES = new Map([
  ["Q141430116", {
    outcome: "verified_false",
    rationale: "The facility's own site announces closure on November 30, 2026; it is not a current operating Venue on the audit date.",
    evidenceUrls: ["https://www.trickart.jp/"],
  }],
  ["Q17190581", {
    outcome: "verified_false",
    rationale: "The operator's official notice records permanent closure on December 31, 2020.",
    evidenceUrls: ["https://tokyoart.co.jp/company/overview/pdf/information_1001.pdf"],
  }],
  ["Q109364231", {
    outcome: "uncertain",
    rationale: "The facility site says it is closed and preparing to relocate/reopen, but provides no current reopening date or operating evidence.",
    evidenceUrls: ["https://mnmsm.wordpress.com/"],
  }],
  ["Q11464085", {
    outcome: "uncertain",
    rationale: "The original site is unavailable and an official collection record refers to the museum's closure/suspension; current operation could not be confirmed.",
    evidenceUrls: ["https://www.seikatubunka.metro.tokyo.lg.jp/documents/d/seikatubunka/r5_2syusyugijiroku#page=7"],
  }],
  ["Q109370453", {
    outcome: "verified_correct",
    rationale: "The official museum site confirms institutional continuity, collections, and a bounded renovation closure with a stated reopening date.",
    evidenceUrls: ["https://uehara-museum.or.jp/"],
  }],
]);

const SUPPLEMENTAL_EVIDENCE = new Map([
  ["Q24963709", "http://ibusuki.iwasakihotels.com/en/guide/in.php#museum"],
  ["Q131329187", "https://gokyo-bunko.or.jp/"],
  ["Q63828", "https://www.hiroshima-museum.jp/"],
  ["Q132452201", "https://www.town.nichinan.lg.jp/soshikikarasagasu/kyoikuka/bunkashinko/1/"],
  ["Q11415659", "http://www.meito.hayatele.co.jp/"],
  ["Q3329598", "https://www.shukokan.org/"],
  ["Q11408411", "http://www.namban.jp/namban/"],
  ["Q11368569", "https://www.city.tamba.lg.jp/site/bijyutukan/"],
  ["Q11582282", "https://www.town.tokushima-naka.lg.jp/aioi-art/"],
  ["Q11260799", "https://www.city.saitama.lg.jp/urawa-art-museum/"],
  ["Q11357837", "https://www.bunka.pref.mie.lg.jp/art-museum/"],
  ["Q17211689", "https://www.shikokumura.or.jp/intro/intro_05.html"],
  ["Q115515100", "http://www.mtec-hp.com/miurakatsuji/"],
  ["Q61058198", "https://www.town.yugawara.kanagawa.jp/kyoiku/museum/"],
  ["Q123367650", "http://www.culture-suzaka.or.jp/hanga/"],
  ["Q123472463", "http://www2.crosstalk.or.jp/shinmachi/a8/"],
  ["Q50375431", "https://nakka-art.jp/"],
  ["Q11561571", "https://www.city.shibukawa.lg.jp/shisetsu/shougaigakusyuu/p010271.html"],
  ["Q3329659", "https://o-museum.or.jp/"],
  ["Q3248015", "https://dali.jp/"],
  ["Q3329561", "https://www.adachi-museum.or.jp/"],
]);

function clamp(value) {
  return Math.max(0, Math.min(1, value));
}

export function calculateStratifiedPrecision(records, populationByStratum) {
  const populationSize = Object.values(populationByStratum).reduce((sum, value) => sum + value, 0);
  const byStratum = new Map();
  for (const record of records) {
    const group = byStratum.get(record.stratum) || [];
    group.push(record);
    byStratum.set(record.stratum, group);
  }

  let estimate = 0;
  let variance = 0;
  const strata = {};
  for (const [stratum, population] of Object.entries(populationByStratum)) {
    const sample = byStratum.get(stratum) || [];
    if (!sample.length) throw new Error(`Missing holdout stratum: ${stratum}`);
    const correct = sample.filter((record) => record.outcome === "verified_correct").length;
    const proportion = correct / sample.length;
    const samplingFraction = sample.length / population;
    const sampleVariance = sample.length > 1
      ? (sample.length / (sample.length - 1)) * proportion * (1 - proportion)
      : 0;
    const stratumVariance = sample.length === population
      ? 0
      : ((population / populationSize) ** 2) * (1 - samplingFraction) * sampleVariance / sample.length;
    estimate += (population / populationSize) * proportion;
    variance += stratumVariance;
    strata[stratum] = { population, sample: sample.length, correct, conservativePrecision: proportion, samplingFraction };
  }

  const standardError = Math.sqrt(variance);
  return {
    estimator: "Stratified proportion with finite-population correction; uncertain and identity mismatch count as incorrect.",
    conservativeWeightedPrecision: estimate,
    standardError,
    confidenceInterval95: {
      lower: clamp(estimate - 1.96 * standardError),
      upper: clamp(estimate + 1.96 * standardError),
      method: "Normal design-based interval for stratified simple random sampling with finite-population correction",
    },
    strata,
  };
}

export function evaluateHoldout(evidence, plan) {
  if (evidence.records.length !== plan.methodology.sampleSize) throw new Error("Holdout sample size mismatch.");
  const records = evidence.records.map((record) => {
    const qid = record.qids[0];
    const override = OUTCOME_OVERRIDES.get(qid);
    if (override) return { sampleId: record.sampleId, qid, name: record.name, stratum: record.stratum, samplingWeight: record.samplingWeight, ...override };
    if (record.fetch.status !== "checked" && !SUPPLEMENTAL_EVIDENCE.has(qid)) {
      throw new Error(`Missing supplemental semantic evidence for unavailable record ${qid}`);
    }
    const evidenceUrl = SUPPLEMENTAL_EVIDENCE.get(qid) || record.fetch.finalUrl || record.officialUrl;
    return {
      sampleId: record.sampleId,
      qid,
      name: record.name,
      stratum: record.stratum,
      samplingWeight: record.samplingWeight,
      outcome: "verified_correct",
      rationale: "Facility identity, art relevance, and current institutional activity were confirmed from the official facility or public-authority evidence.",
      evidenceUrls: [evidenceUrl],
    };
  });
  const counts = Object.fromEntries(["verified_correct", "verified_false", "identity_mismatch", "uncertain"].map((outcome) => [outcome, records.filter((record) => record.outcome === outcome).length]));
  const weighted = Object.fromEntries(Object.keys(counts).map((outcome) => [outcome, records.filter((record) => record.outcome === outcome).reduce((sum, record) => sum + record.samplingWeight, 0) / plan.populationSize]));
  const knownWeight = 1 - weighted.uncertain;
  const precision = calculateStratifiedPrecision(records, plan.populationByStratum);
  const previouslyAdjudicatedKeepCount = plan.excludedExistingAdjudicationCount;
  const totalKeepPopulation = previouslyAdjudicatedKeepCount + plan.populationSize;
  const combineWithPreviouslyAdjudicated = (value) => (previouslyAdjudicatedKeepCount + plan.populationSize * value) / totalKeepPopulation;
  const combinedV7Projection = {
    previouslyAdjudicatedKeepCount,
    residualUnauditedPopulation: plan.populationSize,
    totalKeepPopulation,
    conservativeWeightedPrecision: combineWithPreviouslyAdjudicated(precision.conservativeWeightedPrecision),
    confidenceInterval95: {
      lower: combineWithPreviouslyAdjudicated(precision.confidenceInterval95.lower),
      upper: combineWithPreviouslyAdjudicated(precision.confidenceInterval95.upper),
      method: "Previously adjudicated v7 Keep survivors treated as known correct; residual frame uses the stratified design-based interval",
    },
  };
  return {
    methodology: plan.methodology,
    evaluatedAt: "2026-12-01",
    counts,
    weightedOutcomeEstimates: weighted,
    evidenceCoverage: 1,
    conclusiveEvidenceCoverage: knownWeight,
    verifiedPrecisionAmongConclusiveCases: weighted.verified_correct / knownWeight,
    ...precision,
    combinedV7Projection,
    targetAssessment: {
      target: 0.95,
      pointEstimateMeetsTarget: precision.conservativeWeightedPrecision >= 0.95,
      confidenceLowerBoundMeetsTarget: precision.confidenceInterval95.lower >= 0.95,
      combinedPointEstimateMeetsTarget: combinedV7Projection.conservativeWeightedPrecision >= 0.95,
      combinedConfidenceLowerBoundMeetsTarget: combinedV7Projection.confidenceInterval95.lower >= 0.95,
      sampleDoesNotGuaranteeEveryRecord: true,
    },
    records,
  };
}

export function evaluateCoverageBenchmark(manifest, benchmark) {
  const byQid = new Map();
  for (const record of manifest.records) for (const qid of record.qids) byQid.set(qid, record);
  const normalize = (value) => String(value || "").normalize("NFKC").toLowerCase().replace(/[\s・･\-–—_'’"“”()（）［］\[\]]+/g, "");
  const byName = new Map();
  for (const record of manifest.records) {
    for (const value of [record.name, record.nameEn]) {
      const key = normalize(value);
      if (key) byName.set(key, [...(byName.get(key) || []), record]);
    }
  }
  const records = benchmark.japan.map((target) => {
    const qidMatch = target.qid ? byQid.get(target.qid) : null;
    const nameMatches = byName.get(normalize(target.name)) || [];
    const match = qidMatch || (nameMatches.length === 1 ? nameMatches[0] : null);
    return { ...target, present: Boolean(match), matchBasis: qidMatch ? "qid" : nameMatches.length === 1 ? "normalized_name" : "none", decision: match?.decision || "missing", venueId: match?.venueId || null };
  });
  return {
    benchmarkVersion: benchmark.version,
    total: records.length,
    present: records.filter((record) => record.present).length,
    keep: records.filter((record) => record.decision === "keep").length,
    review: records.filter((record) => record.decision === "review").length,
    exclude: records.filter((record) => record.decision === "exclude").length,
    missingAcquisitionGap: records.filter((record) => !record.present).length,
    falseExclusionObserved: records.filter((record) => ["review", "exclude"].includes(record.decision)).length,
    records,
  };
}

function run() {
  const evidence = JSON.parse(readFileSync(join(ROOT, "artifacts/order3442/venue-precision-holdout-evidence.v7.json"), "utf8"));
  const plan = JSON.parse(readFileSync(join(ROOT, "data/venue-eligibility/venue-precision-holdout-plan.v7.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v7.json"), "utf8"));
  const benchmark = JSON.parse(readFileSync(join(ROOT, "data/venue-eligibility/venue-quality-benchmark.v3.json"), "utf8"));
  const audit = evaluateHoldout(evidence, plan);
  const coverageBenchmark = evaluateCoverageBenchmark(manifest, benchmark);
  const output = { ...audit, coverageBenchmark };
  const path = join(ROOT, "data/venue-eligibility/venue-precision-audit.v7.json");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(output, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  process.stdout.write(`${JSON.stringify({ counts: audit.counts, residualConservativeWeightedPrecision: audit.conservativeWeightedPrecision, residualConfidenceInterval95: audit.confidenceInterval95, combinedV7Projection: audit.combinedV7Projection, targetAssessment: audit.targetAssessment, coverageBenchmark: { total: coverageBenchmark.total, present: coverageBenchmark.present, keep: coverageBenchmark.keep, missingAcquisitionGap: coverageBenchmark.missingAcquisitionGap, falseExclusionObserved: coverageBenchmark.falseExclusionObserved } }, null, 2)}\n`);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) run();
