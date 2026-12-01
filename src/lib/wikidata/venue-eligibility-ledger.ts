import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assessVenueEligibility,
  VENUE_ELIGIBILITY_POLICY_VERSION,
  type VenueEligibilityAssessment,
  type VenueEligibilityDecision,
  type VenueEligibilityInput,
} from "./venue-eligibility";

export const VENUE_ELIGIBILITY_MANIFEST_V2_CHECKSUM = "8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416";

export type VenueEligibilityGate = {
  active: boolean;
  decision: VenueEligibilityDecision | null;
  reasonCode: string;
  decisionId?: string;
  policyVersion?: string;
  manifestChecksum?: string;
  origin?: string;
};

function gateRecord(value: unknown): VenueEligibilityGate {
  const row = (value || {}) as Record<string, unknown>;
  const decision = row.decision === "keep" || row.decision === "review" || row.decision === "exclude" ? row.decision : null;
  return {
    active: row.active === true,
    decision,
    reasonCode: typeof row.reasonCode === "string" ? row.reasonCode : "unclassified",
    decisionId: typeof row.decisionId === "string" ? row.decisionId : undefined,
    policyVersion: typeof row.policyVersion === "string" ? row.policyVersion : undefined,
    manifestChecksum: typeof row.manifestChecksum === "string" ? row.manifestChecksum : undefined,
    origin: typeof row.origin === "string" ? row.origin : undefined,
  };
}
export async function getVenueEligibilityGate(
  db: SupabaseClient,
  input: { venueId?: string | null; sourceKey?: string; externalId?: string },
) {
  const { data, error } = await db.rpc("venue_eligibility_gate", {
    p_venue_id: input.venueId || null,
    p_source_key: input.sourceKey || "wikidata",
    p_external_id: input.externalId || "",
  });
  if (error) throw error;
  return gateRecord(data);
}

export async function filterEligibleVenueIds(db: SupabaseClient, venueIds: string[]) {
  if (!venueIds.length) return [];
  const { data, error } = await db.rpc("filter_venue_resolution_ids", { p_ids: [...new Set(venueIds)] });
  if (error) throw error;
  return Array.isArray(data) ? data.filter((id): id is string => typeof id === "string") : [];
}

export function acquisitionEligibilityEventKey(sourceKey: string, externalId: string, assessment: VenueEligibilityAssessment, venueId?: string | null) {
  return `automatic:${VENUE_ELIGIBILITY_POLICY_VERSION}:${venueId ? `venue:${venueId}` : `source:${sourceKey}:${externalId}`}:${assessment.decision}:${assessment.reasonCode}`;
}

export async function recordAutomaticVenueEligibility(
  db: SupabaseClient,
  input: { venueId?: string | null; sourceKey: string; externalId: string; assessment: VenueEligibilityAssessment },
) {
  const { error } = await db.rpc("record_venue_eligibility_decision", {
    p_venue_id: input.venueId || null,
    p_source_key: input.sourceKey,
    p_external_id: input.externalId,
    p_decision: input.assessment.decision,
    p_reason_code: input.assessment.reasonCode,
    p_evidence: {
      confidence: input.assessment.confidence,
      matchedClassIds: input.assessment.matchedClassIds,
      evidenceUrls: input.assessment.evidenceUrls,
      relationStateComplete: input.assessment.relationStateComplete,
    },
    p_policy_version: VENUE_ELIGIBILITY_POLICY_VERSION,
    p_manifest_checksum: VENUE_ELIGIBILITY_MANIFEST_V2_CHECKSUM,
    p_decision_origin: "automatic_gate",
    p_event_key: acquisitionEligibilityEventKey(input.sourceKey, input.externalId, input.assessment, input.venueId),
  });
  if (error) throw error;
}

export async function recordManualVenueEligibility(db: SupabaseClient, venueId: string, sourceKey = "manual", externalId = venueId) {
  const { error } = await db.rpc("record_venue_eligibility_decision", {
    p_venue_id: venueId,
    p_source_key: sourceKey,
    p_external_id: externalId,
    p_decision: "keep",
    p_reason_code: "explicit_manual_creation",
    p_evidence: { operatorBoundary: "admin_manual_creation" },
    p_policy_version: VENUE_ELIGIBILITY_POLICY_VERSION,
    p_manifest_checksum: VENUE_ELIGIBILITY_MANIFEST_V2_CHECKSUM,
    p_decision_origin: "manual_admin_creation",
    p_event_key: `manual:${venueId}`,
  });
  if (error) throw error;
}

export async function evaluateVenueAcquisitionEligibility(
  db: SupabaseClient,
  input: VenueEligibilityInput & { venueId?: string | null; sourceKey: string; externalId: string },
) {
  const existing = await getVenueEligibilityGate(db, input);
  if (!existing.active) return { allowed: true, gate: existing, assessment: null as VenueEligibilityAssessment | null };
  if (existing.decision && existing.reasonCode !== "unclassified") {
    return { allowed: existing.decision === "keep", gate: existing, assessment: null as VenueEligibilityAssessment | null };
  }

  const assessment = assessVenueEligibility(input);
  await recordAutomaticVenueEligibility(db, { venueId: input.venueId, sourceKey: input.sourceKey, externalId: input.externalId, assessment });
  return {
    allowed: assessment.decision === "keep",
    gate: { active: true, decision: assessment.decision, reasonCode: assessment.reasonCode } satisfies VenueEligibilityGate,
    assessment,
  };
}
