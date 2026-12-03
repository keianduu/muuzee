import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PROPOSAL_PATH = join(ROOT, "data/venue-coverage/venue-acquisition-manifest.v1.json");
const INPUT_PATH = join(ROOT, "data/venue-coverage/venue-acquisition-execution-input.v2.json");
const OUTPUT_PATH = join(ROOT, "data/venue-coverage/venue-acquisition-manifest.v2.json");
const SUMMARY_PATH = join(ROOT, "data/venue-coverage/venue-acquisition-summary.v2.json");
const V10_PATH = join(ROOT, "artifacts/order3442/venue-eligibility-manifest.v10.json");
const RECONCILIATION_PATH = join(ROOT, "artifacts/order34425/production-reconciliation.v1.json");

const CLASSIFICATIONS = [
  "new_draft_acquisition",
  "existing_review_to_keep",
  "existing_keep_reuse",
  "deferred_ambiguous",
  "no_acquisition",
];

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

export function venueBasicAcquisitionChecksum(version, proposalChecksum, records) {
  return createHash("sha256")
    .update(JSON.stringify(canonical({ version, proposalChecksum, records })))
    .digest("hex");
}

function relationSnapshot(v10, venueId) {
  const record = v10.records.find((candidate) => candidate.venueId === venueId);
  if (!record || record.relationStateComplete !== true) fail(`Missing complete relation snapshot for ${venueId}`);
  const expectedKeys = v10.foreignKeys.map((row) => `${row.table_name}.${row.column_name}`).sort();
  const actual = Object.keys(record.relationCounts?.all || {}).sort();
  if (JSON.stringify(expectedKeys) !== JSON.stringify(actual)) fail(`Incomplete protected relation inventory for ${venueId}`);
  for (const value of Object.values(record.relationCounts.all)) {
    if (!Number.isSafeInteger(value) || value < 0) fail(`Invalid protected relation count for ${venueId}`);
  }
  return record.relationCounts.all;
}

function validateNewDraft(record) {
  if (!record.name || !record.nameEn || !["museum", "gallery", "art_space"].includes(record.venueType)) {
    fail(`New Draft ${record.candidateId} lacks a supported facility identity`);
  }
  if (!/^[A-Z]{2}$/.test(record.countryCode) || !record.city || !record.address) {
    fail(`New Draft ${record.candidateId} lacks a complete physical address`);
  }
  if (!/^https?:\/\//.test(record.officialUrl) || !Array.isArray(record.evidenceUrls) || !record.evidenceUrls.length) {
    fail(`New Draft ${record.candidateId} lacks official evidence`);
  }
}

export function buildVenueBasicAcquisitionManifest(input, proposal, v10, reconciliation) {
  if (input.proposalVersion !== proposal.version || input.proposalChecksum !== proposal.manifestChecksum) {
    fail("Order 344.25 proposal identity mismatch");
  }
  if (proposal.records.length !== 37) fail("Order 344.25 proposal must remain exactly 37 candidates");
  if (reconciliation.target !== input.target.productionProjectRef || reconciliation.manifestChecksum !== proposal.manifestChecksum) {
    fail("Production reconciliation identity mismatch");
  }

  const proposalById = new Map(proposal.records.map((record) => [record.id, record]));
  const reconciliationById = new Map(reconciliation.records.map((record) => [record.candidateId, record]));
  const v10Ids = new Set(v10.records.map((record) => record.venueId));
  const classified = [];
  const seen = new Set();
  const add = (record) => {
    if (!proposalById.has(record.candidateId)) fail(`Execution candidate is outside the approved 37: ${record.candidateId}`);
    if (seen.has(record.candidateId)) fail(`Execution candidate is classified twice: ${record.candidateId}`);
    seen.add(record.candidateId);
    classified.push(record);
  };

  for (const record of input.newDraft) {
    validateNewDraft(record);
    const proposalRecord = proposalById.get(record.candidateId);
    const reconciled = reconciliationById.get(record.candidateId);
    if (reconciled?.productionVenueId || reconciled?.productionDecision !== "absent") {
      fail(`New Draft ${record.candidateId} is no longer absent in Production reconciliation`);
    }
    add({
      candidateId: record.candidateId,
      classification: "new_draft_acquisition",
      sourceCandidateIdentity: proposalRecord.externalIdentity,
      acquisitionSource: { key: "official_website", externalId: `order34425:${record.candidateId}` },
      canonical: {
        slug: `order34425-${record.candidateId}`,
        name: record.name,
        nameEn: record.nameEn,
        venueType: record.venueType,
        countryCode: record.countryCode,
        region: record.region,
        city: record.city,
        postalCode: record.postalCode,
        address: record.address,
        officialUrl: record.officialUrl,
      },
      wikidataQid: record.wikidataQid,
      evidenceUrls: [...new Set(record.evidenceUrls)],
      expectedPublicationStatus: "draft",
    });
  }

  for (const record of input.reviewToKeep) {
    const reconciled = reconciliationById.get(record.candidateId);
    if (reconciled?.productionVenueId !== record.venueId || reconciled?.productionDecision !== "review" || !v10Ids.has(record.venueId)) {
      fail(`Review promotion identity mismatch for ${record.candidateId}`);
    }
    add({
      candidateId: record.candidateId,
      classification: "existing_review_to_keep",
      venueId: record.venueId,
      sourceCandidateIdentity: proposalById.get(record.candidateId).externalIdentity,
      acquisitionSource: { key: record.sourceKey, externalId: record.externalId },
      reasonCode: record.reasonCode,
      evidenceUrls: [...new Set(record.evidenceUrls)],
      protectedRelations: relationSnapshot(v10, record.venueId),
    });
  }

  for (const record of input.existingKeepReuse) {
    const reconciled = reconciliationById.get(record.candidateId);
    if (reconciled?.productionVenueId !== record.venueId || reconciled?.productionDecision !== "keep" || !v10Ids.has(record.venueId)) {
      fail(`Keep reuse identity mismatch for ${record.candidateId}`);
    }
    add({
      candidateId: record.candidateId,
      classification: "existing_keep_reuse",
      venueId: record.venueId,
      sourceCandidateIdentity: proposalById.get(record.candidateId).externalIdentity,
      protectedRelations: relationSnapshot(v10, record.venueId),
    });
  }

  for (const record of input.deferred) {
    if (!proposalById.has(record.candidateId)) fail(`Execution candidate is outside the approved 37: ${record.candidateId}`);
    add({
      candidateId: record.candidateId,
      classification: "deferred_ambiguous",
      sourceCandidateIdentity: proposalById.get(record.candidateId).externalIdentity,
      reason: record.reason,
      evidenceUrls: [...new Set(record.evidenceUrls)],
    });
  }
  for (const record of input.noAcquisition) {
    if (!proposalById.has(record.candidateId)) fail(`Execution candidate is outside the approved 37: ${record.candidateId}`);
    add({
      candidateId: record.candidateId,
      classification: "no_acquisition",
      sourceCandidateIdentity: proposalById.get(record.candidateId).externalIdentity,
      reason: record.reason,
    });
  }

  if (seen.size !== proposal.records.length || proposal.records.some((record) => !seen.has(record.id))) {
    fail("Every approved proposal candidate must be classified exactly once");
  }
  const records = classified.sort((left, right) => left.candidateId.localeCompare(right.candidateId));
  const manifestChecksum = venueBasicAcquisitionChecksum(input.version, input.proposalChecksum, records);
  const counts = Object.fromEntries(CLASSIFICATIONS.map((classification) => [
    classification,
    records.filter((record) => record.classification === classification).length,
  ]));
  if (counts.new_draft_acquisition !== 28 || counts.existing_review_to_keep !== 2
    || counts.existing_keep_reuse !== 4 || counts.deferred_ambiguous !== 1 || counts.no_acquisition !== 2) {
    fail("Order 344.25 execution partition is not the approved bounded result");
  }
  const baseline = proposal.baseline;
  const expectedProduction = {
    physicalVenues: baseline.physicalVenues + counts.new_draft_acquisition,
    keep: baseline.keep + counts.new_draft_acquisition + counts.existing_review_to_keep,
    review: baseline.review - counts.existing_review_to_keep,
    exclude: baseline.exclude,
  };
  return {
    manifest: {
      scope: input.scope,
      version: input.version,
      proposalVersion: input.proposalVersion,
      proposalChecksum: input.proposalChecksum,
      manifestChecksum,
      activeEligibilityPolicy: input.activeEligibilityPolicy,
      target: input.target,
      baseline,
      expectedProduction,
      records,
    },
    summary: {
      scope: input.scope,
      version: input.version,
      proposalChecksum: input.proposalChecksum,
      manifestChecksum,
      candidateCount: records.length,
      counts,
      expectedProduction,
      safeguards: {
        scopeExpansion: 0,
        migration: 0,
        venueDeletion: 0,
        excludeRestoration: 0,
        policyReplacement: 0,
        worksMutation: 0,
        imageAcquisition: 0,
        publication: 0,
      },
    },
  };
}

function main() {
  const input = JSON.parse(readFileSync(INPUT_PATH, "utf8"));
  const proposal = JSON.parse(readFileSync(PROPOSAL_PATH, "utf8"));
  const v10 = JSON.parse(readFileSync(V10_PATH, "utf8"));
  const reconciliation = JSON.parse(readFileSync(RECONCILIATION_PATH, "utf8"));
  const { manifest, summary } = buildVenueBasicAcquisitionManifest(input, proposal, v10, reconciliation);
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(SUMMARY_PATH, `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({
    version: manifest.version,
    checksum: manifest.manifestChecksum,
    candidates: summary.candidateCount,
    counts: summary.counts,
    expectedProduction: summary.expectedProduction,
  }, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
