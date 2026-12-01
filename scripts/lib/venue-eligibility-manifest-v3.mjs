import { createHash } from "node:crypto";

export const VENUE_ELIGIBILITY_V3_MANIFEST_FIELDS = [
  "venueId",
  "qids",
  "name",
  "nameEn",
  "venueType",
  "publicationStatus",
  "officialUrl",
  "countryCode",
  "directTypeIds",
  "discoveryRootIds",
  "previousDecision",
  "decision",
  "transition",
  "transitionReason",
  "facilityCategory",
  "identityEvidence",
  "relevanceEvidence",
  "activityEvidence",
  "confidence",
  "reasonCode",
  "matchedClassIds",
  "evidenceUrls",
  "geographicScope",
  "relationStateComplete",
  "relationCounts",
  "relationImpact",
];

function orderedObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
}

function canonicalRecord(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("Venue eligibility v3 record must be an object");
  const actual = Object.keys(record).sort();
  const expected = [...VENUE_ELIGIBILITY_V3_MANIFEST_FIELDS].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Venue eligibility v3 record schema mismatch: ${String(record.venueId || "unknown")}`);
  }
  return {
    venueId: record.venueId,
    qids: record.qids,
    name: record.name,
    nameEn: record.nameEn,
    venueType: record.venueType,
    publicationStatus: record.publicationStatus,
    officialUrl: record.officialUrl,
    countryCode: record.countryCode,
    directTypeIds: record.directTypeIds,
    discoveryRootIds: record.discoveryRootIds,
    previousDecision: record.previousDecision,
    decision: record.decision,
    transition: record.transition,
    transitionReason: record.transitionReason,
    facilityCategory: record.facilityCategory,
    identityEvidence: record.identityEvidence,
    relevanceEvidence: record.relevanceEvidence,
    activityEvidence: record.activityEvidence,
    confidence: record.confidence,
    reasonCode: record.reasonCode,
    matchedClassIds: record.matchedClassIds,
    evidenceUrls: record.evidenceUrls,
    geographicScope: record.geographicScope,
    relationStateComplete: record.relationStateComplete,
    relationCounts: {
      all: orderedObject(record.relationCounts.all, "all relation evidence"),
      serviceProtection: orderedObject(record.relationCounts.serviceProtection, "service relation evidence"),
      auditHistory: orderedObject(record.relationCounts.auditHistory, "audit relation evidence"),
    },
    relationImpact: {
      hasServiceProtection: record.relationImpact.hasServiceProtection === true,
      hasAuditHistory: record.relationImpact.hasAuditHistory === true,
      serviceProtectionTotal: Number(record.relationImpact.serviceProtectionTotal || 0),
      auditHistoryTotal: Number(record.relationImpact.auditHistoryTotal || 0),
    },
  };
}

export function canonicalVenueEligibilityV3Content(policyVersion, records) {
  if (typeof policyVersion !== "string" || !policyVersion) throw new Error("Venue eligibility v3 policy version is required");
  if (!Array.isArray(records)) throw new Error("Venue eligibility v3 records must be an array");
  return JSON.stringify({
    policyVersion,
    records: [...records]
      .sort((left, right) => String(left?.venueId || "").localeCompare(String(right?.venueId || "")))
      .map(canonicalRecord),
  });
}

export function venueEligibilityV3Checksum(policyVersion, records) {
  return createHash("sha256").update(canonicalVenueEligibilityV3Content(policyVersion, records)).digest("hex");
}
