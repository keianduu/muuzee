import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SOURCE_PATH = join(ROOT, "data/venue-coverage/venue-expansion-candidates.v1.json");
const MANIFEST_PATH = join(ROOT, "data/venue-coverage/venue-acquisition-manifest.v1.json");
const SUMMARY_PATH = join(ROOT, "data/venue-coverage/venue-acquisition-summary.v1.json");
const PRIVATE_RECONCILIATION_PATH = join(ROOT, "artifacts/order34425/production-reconciliation.v1.json");
const V10_MANIFEST_PATH = join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v10.json");

const CURRENT_DECISIONS = new Set(["keep", "review", "exclude", "absent", "ambiguous"]);
const ACTIONS = new Set([
  "acquire_draft",
  "review_before_acquisition",
  "review_existing_decision",
  "no_change_existing_keep",
  "no_acquisition_historical",
  "no_acquisition_ambiguous_source",
]);

function fail(message) {
  throw new Error(message);
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

export function venueCoverageManifestChecksum(version, records) {
  return createHash("sha256").update(JSON.stringify(canonical({ version, records }))).digest("hex");
}

function countBy(records, key) {
  return Object.fromEntries([...new Set(records.map((record) => record[key]))].sort().map((value) => [
    value,
    records.filter((record) => record[key] === value).length,
  ]));
}

export function validateVenueCoverageSource(source) {
  if (source.scope !== "order34425-venue-coverage-expansion") fail("Unexpected Venue coverage scope.");
  if (!/^\d{4}-\d{2}-\d{2}\.\d+-proposal$/.test(source.version)) fail("Venue coverage version is invalid.");
  if (!Array.isArray(source.records) || source.records.length < 20) fail("Venue coverage records are incomplete.");
  if (!Array.isArray(source.sourceCoverage) || source.sourceCoverage.length < 4) fail("Venue source coverage evidence is incomplete.");

  const ids = new Set();
  const identities = new Set();
  for (const record of source.records) {
    if (!record.id || ids.has(record.id)) fail(`Duplicate or missing candidate ID: ${record.id || "(missing)"}`);
    ids.add(record.id);
    if (!record.name || !["domestic", "overseas"].includes(record.scope)) fail(`Candidate ${record.id} lacks identity scope.`);
    if (!/^[A-Z]{2}$/.test(record.countryCode)) fail(`Candidate ${record.id} has an invalid country code.`);
    if (!record.externalIdentity?.type || !record.externalIdentity?.value) fail(`Candidate ${record.id} lacks stable external identity.`);
    const identity = `${record.externalIdentity.type}:${record.externalIdentity.value}`;
    if (identities.has(identity)) fail(`Duplicate external identity: ${identity}`);
    identities.add(identity);
    if (!CURRENT_DECISIONS.has(record.currentDecision)) fail(`Candidate ${record.id} has an invalid current decision.`);
    if (!ACTIONS.has(record.proposedAction)) fail(`Candidate ${record.id} has an invalid proposed action.`);
    if (!record.officialUrl?.startsWith("https://") || !record.addressEvidenceUrl?.startsWith("https://")) fail(`Candidate ${record.id} lacks HTTPS official/address evidence.`);
    if (!Array.isArray(record.eligibilityEvidenceUrls) || !record.eligibilityEvidenceUrls.length || record.eligibilityEvidenceUrls.some((url) => !url.startsWith("https://"))) fail(`Candidate ${record.id} lacks eligibility evidence.`);
    if (!record.reason || !["high", "medium", "low"].includes(record.confidence)) fail(`Candidate ${record.id} lacks adjudication rationale.`);
    if (!record.relationImpact || !Number.isInteger(record.relationImpact.potentialWorkCandidates) || record.relationImpact.potentialWorkCandidates < 0) fail(`Candidate ${record.id} has invalid relation impact.`);
  }
  return source;
}

export function buildVenueCoverageManifest(source) {
  validateVenueCoverageSource(source);
  const records = [...source.records].sort((left, right) => left.id.localeCompare(right.id));
  const manifestChecksum = venueCoverageManifestChecksum(source.version, records);
  const workCandidateGroups = new Map();
  for (const record of records) {
    const group = record.relationImpact.workCandidateGroup || record.id;
    workCandidateGroups.set(group, Math.max(workCandidateGroups.get(group) || 0, record.relationImpact.potentialWorkCandidates));
  }
  const manifest = {
    scope: source.scope,
    version: source.version,
    reviewedAt: source.reviewedAt,
    manifestChecksum,
    baseline: source.baseline,
    sourceCoverage: source.sourceCoverage,
    records,
  };
  const summary = {
    scope: source.scope,
    version: source.version,
    reviewedAt: source.reviewedAt,
    manifestChecksum,
    candidateCount: records.length,
    byScope: countBy(records, "scope"),
    byCurrentDecision: countBy(records, "currentDecision"),
    byProposedAction: countBy(records, "proposedAction"),
    byRegion: countBy(records, "region"),
    proposedDraftAcquisitions: records.filter((record) => record.proposedAction === "acquire_draft").length,
    reviewBeforeAcquisition: records.filter((record) => record.proposedAction === "review_before_acquisition").length,
    potentialWorkCandidatesCovered: [...workCandidateGroups.values()].reduce((sum, count) => sum + count, 0),
    potentialWorkCandidateReferences: records.reduce((sum, record) => sum + record.relationImpact.potentialWorkCandidates, 0),
    safeguards: {
      productionMutation: 0,
      policyActivation: 0,
      canonicalVenueMutation: 0,
      worksMutation: 0,
      productionVenueUuidsTracked: false,
      note: "Production UUID reconciliation is written only under git-ignored artifacts/order34425.",
    },
  };
  return { manifest, summary };
}

function privateReconciliation(manifest) {
  if (!existsSync(V10_MANIFEST_PATH)) return null;
  const v10 = JSON.parse(readFileSync(V10_MANIFEST_PATH, "utf8"));
  const byQid = new Map();
  for (const record of v10.records || []) for (const qid of record.qids || []) byQid.set(qid, record);
  const records = manifest.records.map((candidate) => {
    const existing = candidate.externalIdentity.type === "wikidata_qid" ? byQid.get(candidate.externalIdentity.value) : null;
    return {
      candidateId: candidate.id,
      currentDecision: candidate.currentDecision,
      productionVenueId: existing?.venueId || null,
      productionDecision: existing?.decision || "absent",
      identityMatchedBy: existing ? "exact_qid" : "none",
    };
  });
  for (const record of records) {
    if (["keep", "review", "exclude"].includes(record.currentDecision) && record.productionDecision !== record.currentDecision) {
      fail(`Private Production reconciliation drift for ${record.candidateId}.`);
    }
  }
  return { target: "lqinmolonctddovltujy", manifestChecksum: manifest.manifestChecksum, records };
}

function main() {
  const source = JSON.parse(readFileSync(SOURCE_PATH, "utf8"));
  const { manifest, summary } = buildVenueCoverageManifest(source);
  mkdirSync(dirname(MANIFEST_PATH), { recursive: true });
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(SUMMARY_PATH, `${JSON.stringify(summary, null, 2)}\n`);
  const reconciliation = privateReconciliation(manifest);
  if (reconciliation) {
    mkdirSync(dirname(PRIVATE_RECONCILIATION_PATH), { recursive: true });
    writeFileSync(PRIVATE_RECONCILIATION_PATH, `${JSON.stringify(reconciliation, null, 2)}\n`);
  }
  console.log(JSON.stringify({
    version: manifest.version,
    checksum: manifest.manifestChecksum,
    candidates: summary.candidateCount,
    domestic: summary.byScope.domestic,
    overseas: summary.byScope.overseas,
    proposedDraftAcquisitions: summary.proposedDraftAcquisitions,
    privateReconciliationWritten: Boolean(reconciliation),
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
