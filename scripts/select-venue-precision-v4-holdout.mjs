import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MANIFEST = join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v4.json");
const EXISTING_REVIEW = join(ROOT, "data/venue-eligibility/venue-semantic-review.v4.json");
const PRIVATE_SAMPLE = join(ROOT, "artifacts/order3442/venue-precision-holdout.v4.json");
const PUBLIC_PLAN = join(ROOT, "data/venue-eligibility/venue-precision-holdout-plan.v4.json");

export const HOLDOUT_SEED = "order3442-phase-c2-final-independent-holdout-2026-12-01";
export const HOLDOUT_SIZE = 120;

const REGIONS = {
  hokkaido: ["北海道"],
  tohoku: ["青森", "岩手", "宮城", "秋田", "山形", "福島"],
  kanto: ["茨城", "栃木", "群馬", "埼玉", "千葉", "東京", "神奈川"],
  chubu: ["新潟", "富山", "石川", "福井", "山梨", "長野", "岐阜", "静岡", "愛知"],
  kansai: ["三重", "滋賀", "京都", "大阪", "兵庫", "奈良", "和歌山"],
  chugoku: ["鳥取", "島根", "岡山", "広島", "山口"],
  shikoku: ["徳島", "香川", "愛媛", "高知"],
  kyushu_okinawa: ["福岡", "佐賀", "長崎", "熊本", "大分", "宮崎", "鹿児島", "沖縄"],
};

// P131 was intentionally stored as an unsplit locality label. Only map locality
// names whose prefectural location is unambiguous; generic ward/neighborhood
// labels remain unknown rather than being guessed.
const MUNICIPALITY_REGIONS = {
  hokkaido: ["小樽市", "岩見沢市", "置戸町"],
  tohoku: ["いわき市", "五所川原市", "北塩原村", "大崎市", "奥州市", "岩手県雫石町", "栗原市", "由利本荘市", "登米市", "酒田市", "雫石町", "須賀川市"],
  kanto: ["みなかみ町", "佐倉市", "宇都宮市", "川口市", "渋川市", "湯河原町", "町田市", "筑西市", "蓮田市", "高尾町"],
  chubu: ["下田市", "十日町市", "南魚沼市", "佐久市", "安曇野市", "富士吉田市", "富士河口湖町", "富山市", "岐阜市", "清須市", "熱海市", "立科町", "西尾市", "諏訪市", "越前市", "軽井沢町", "郡上市", "長久手市", "須坂市", "高岡市"],
  kansai: ["三木市", "丹波市", "伊勢市", "向日市", "宝塚市", "桑名市", "津市", "淡路市", "長浜市"],
  chugoku: ["安来市", "安芸高田市", "岩国市", "廿日市市", "日南町", "松江市", "浜田市", "鳥取市"],
  shikoku: ["今治市", "善通寺市", "土庄町", "坂出市", "新居浜市", "松山市", "直島町", "西予市", "那賀町", "高松市"],
  kyushu_okinawa: ["五島市", "佐世保市", "別府市", "唐津市", "大分市", "南阿蘇村", "宇城市", "奄美市", "枕崎市", "津奈木町", "那覇市", "鹿児島市"],
};

function normalize(value) {
  return String(value || "").normalize("NFKC");
}

export function macroRegion(metadata = {}) {
  const text = [metadata.prefecture, metadata.region, metadata.city].map(normalize).join(" ");
  for (const [region, tokens] of Object.entries(REGIONS)) {
    if (tokens.some((token) => text.includes(token))) return region;
  }
  const locality = normalize(metadata.region || metadata.city);
  for (const [region, tokens] of Object.entries(MUNICIPALITY_REGIONS)) {
    if (tokens.includes(locality)) return region;
  }
  return "unknown";
}

function evidenceStrength(record) {
  return record.evidenceUrls?.length || record.officialUrl ? "official_available" : "saved_payload_only";
}

function sampleCategory(record) {
  return ["art_museum", "contemporary_art", "gallery", "craft_design", "photography", "sculpture"].includes(record.facilityCategory)
    ? record.facilityCategory
    : "other";
}

function hash(value, seed = HOLDOUT_SEED) {
  return createHash("sha256").update(`${seed}:${value}`).digest("hex");
}

function stratumKey(record, metadata) {
  return `${sampleCategory(record)}|${macroRegion(metadata)}|${evidenceStrength(record)}`;
}

export function allocateStratifiedSample(populationByStratum, sampleSize) {
  const entries = Object.entries(populationByStratum).sort(([left], [right]) => left.localeCompare(right));
  if (entries.length > sampleSize) throw new Error(`Holdout has ${entries.length} non-empty strata but sample size is ${sampleSize}.`);
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  const allocation = Object.fromEntries(entries.map(([key]) => [key, 1]));
  let remaining = sampleSize - entries.length;
  const shares = entries.map(([key, count]) => {
    const available = count - 1;
    const exact = total ? remaining * count / total : 0;
    const floor = Math.min(available, Math.floor(exact));
    allocation[key] += floor;
    return { key, available, remainder: exact - floor };
  });
  remaining = sampleSize - Object.values(allocation).reduce((sum, count) => sum + count, 0);
  while (remaining > 0) {
    const candidate = shares
      .filter(({ key, available }) => allocation[key] - 1 < available)
      .sort((left, right) => right.remainder - left.remainder || left.key.localeCompare(right.key))[0];
    if (!candidate) throw new Error("Unable to allocate the requested holdout without replacement.");
    allocation[candidate.key] += 1;
    candidate.remainder = -1;
    remaining -= 1;
  }
  return allocation;
}

export function selectHoldout(manifest, existingReview, sampleSize = HOLDOUT_SIZE, seed = HOLDOUT_SEED) {
  const excludedQids = new Set((existingReview.records || []).map((record) => record.qid));
  const metadataByVenue = new Map((manifest.samplingMetadata || []).map((row) => [row.venueId, row]));
  const eligible = manifest.records.filter((record) => record.decision === "keep" && !record.qids.some((qid) => excludedQids.has(qid)));
  const groups = new Map();
  for (const record of eligible) {
    const metadata = metadataByVenue.get(record.venueId);
    if (!metadata) throw new Error(`Missing sampling metadata: ${record.venueId}`);
    const key = stratumKey(record, metadata);
    groups.set(key, [...(groups.get(key) || []), { record, metadata }]);
  }
  const populationByStratum = Object.fromEntries([...groups.entries()].map(([key, records]) => [key, records.length]).sort());
  const allocation = allocateStratifiedSample(populationByStratum, sampleSize);
  const selected = [];
  for (const [key, records] of [...groups.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    const ordered = records.sort((left, right) => hash(left.record.venueId, seed).localeCompare(hash(right.record.venueId, seed)));
    const probability = allocation[key] / records.length;
    selected.push(...ordered.slice(0, allocation[key]).map(({ record, metadata }) => ({
      sampleId: hash(record.venueId, seed).slice(0, 16),
      stratum: key,
      selectionProbability: probability,
      samplingWeight: 1 / probability,
      qids: record.qids,
      name: record.name,
      officialUrl: record.officialUrl,
      facilityCategory: record.facilityCategory,
      evidenceStrength: evidenceStrength(record),
      region: macroRegion(metadata),
      regionSource: { region: metadata.region, prefecture: metadata.prefecture, city: metadata.city },
      directTypeIds: record.directTypeIds,
      reasonCode: record.reasonCode,
    })));
  }
  return {
    populationSize: eligible.length,
    excludedExistingAdjudicationCount: manifest.records.filter((record) => record.decision === "keep").length - eligible.length,
    populationByStratum,
    allocation,
    selected: selected.sort((left, right) => left.sampleId.localeCompare(right.sampleId)),
  };
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

function run() {
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
  const existingReview = JSON.parse(readFileSync(EXISTING_REVIEW, "utf8"));
  const result = selectHoldout(manifest, existingReview);
  const methodology = {
    policyVersion: manifest.policyVersion,
    manifestChecksum: manifest.checksum,
    randomSeed: HOLDOUT_SEED,
    sampleSize: result.selected.length,
    samplingFrame: "Manifest v4 Keep after policy freeze, excluding all Phase C.1 existing-sample adjudication QIDs",
    dimensions: ["facility category", "Japanese macro-region", "evidence strength"],
    allocation: "Every non-empty stratum receives at least one record; remaining slots use proportional largest-remainder allocation without replacement.",
    selection: "SHA-256 seeded deterministic ordering within each stratum",
    estimator: "Horvitz-Thompson-style stratum weighting using recorded inclusion probabilities; Uncertain is incorrect in the conservative estimate.",
  };
  writeJson(PRIVATE_SAMPLE, { methodology, ...result });
  writeJson(PUBLIC_PLAN, {
    methodology,
    populationSize: result.populationSize,
    excludedExistingAdjudicationCount: result.excludedExistingAdjudicationCount,
    populationByStratum: result.populationByStratum,
    allocation: result.allocation,
    selectedSampleIds: result.selected.map((record) => record.sampleId),
    privatePacket: "artifacts/order3442/venue-precision-holdout.v4.json (Git-ignored)",
  });
  process.stdout.write(`${JSON.stringify({
    policyVersion: manifest.policyVersion,
    manifestChecksum: manifest.checksum,
    populationSize: result.populationSize,
    excludedExistingAdjudicationCount: result.excludedExistingAdjudicationCount,
    stratumCount: Object.keys(result.populationByStratum).length,
    sampleSize: result.selected.length,
  }, null, 2)}\n`);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) run();
