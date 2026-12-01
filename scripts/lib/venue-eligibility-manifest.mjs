import { createHash } from "node:crypto";

export const VENUE_ELIGIBILITY_MANIFEST_FIELDS = [
  "venueId",
  "qids",
  "name",
  "nameEn",
  "venueType",
  "publicationStatus",
  "officialUrl",
  "directTypeIds",
  "discoveryRootIds",
  "decision",
  "previousDecision",
  "transition",
  "confidence",
  "reasonCode",
  "matchedClassIds",
  "evidenceUrls",
  "evidenceSources",
  "identityConflicts",
  "relationStateComplete",
  "relationCounts",
];

function orderedObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
}

function canonicalRecord(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new Error("Venue eligibility record must be an object");
  }
  const keys = Object.keys(record).sort();
  const expectedKeys = [...VENUE_ELIGIBILITY_MANIFEST_FIELDS].sort();
  if (JSON.stringify(keys) !== JSON.stringify(expectedKeys)) {
    throw new Error(`Venue eligibility record schema mismatch: ${String(record.venueId || "unknown")}`);
  }
  const identityConflicts = record.identityConflicts;
  if (!identityConflicts || Object.keys(identityConflicts).sort().join(",") !== "conflictingEvidence,multipleQids") {
    throw new Error(`Venue eligibility identity evidence schema mismatch: ${String(record.venueId || "unknown")}`);
  }
  const relationCounts = record.relationCounts;
  if (!relationCounts || Object.keys(relationCounts).sort().join(",") !== "all,auditHistory,serviceProtection") {
    throw new Error(`Venue eligibility relation evidence schema mismatch: ${String(record.venueId || "unknown")}`);
  }
  return {
    venueId: record.venueId,
    qids: record.qids,
    name: record.name,
    nameEn: record.nameEn,
    venueType: record.venueType,
    publicationStatus: record.publicationStatus,
    officialUrl: record.officialUrl,
    directTypeIds: record.directTypeIds,
    discoveryRootIds: record.discoveryRootIds,
    decision: record.decision,
    previousDecision: record.previousDecision,
    transition: record.transition,
    confidence: record.confidence,
    reasonCode: record.reasonCode,
    matchedClassIds: record.matchedClassIds,
    evidenceUrls: record.evidenceUrls,
    evidenceSources: record.evidenceSources,
    identityConflicts: {
      multipleQids: identityConflicts.multipleQids,
      conflictingEvidence: identityConflicts.conflictingEvidence,
    },
    relationStateComplete: record.relationStateComplete,
    relationCounts: {
      all: orderedObject(relationCounts.all, "Venue eligibility all-relation evidence"),
      serviceProtection: orderedObject(relationCounts.serviceProtection, "Venue eligibility service-relation evidence"),
      auditHistory: orderedObject(relationCounts.auditHistory, "Venue eligibility audit-relation evidence"),
    },
  };
}

export function canonicalVenueEligibilityManifestContent(policyVersion, records) {
  if (typeof policyVersion !== "string" || !policyVersion) throw new Error("Venue eligibility policy version is required");
  if (!Array.isArray(records)) throw new Error("Venue eligibility records must be an array");
  const orderedRecords = [...records]
    .sort((left, right) => String(left?.venueId || "").localeCompare(String(right?.venueId || "")))
    .map(canonicalRecord);
  return JSON.stringify({ policyVersion, records: orderedRecords });
}

export function venueEligibilityManifestChecksum(policyVersion, records) {
  const content = canonicalVenueEligibilityManifestContent(policyVersion, records);
  return createHash("sha256").update(content).digest("hex");
}
