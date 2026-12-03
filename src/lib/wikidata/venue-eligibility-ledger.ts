import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assessVenueEligibilityV3,
  VENUE_ELIGIBILITY_V3_POLICY_VERSION,
  type VenueEligibilityV3Assessment,
  type VenueEligibilityV3Decision,
  type VenueEligibilityV3Input,
} from "./venue-eligibility-v3";

export const VENUE_ELIGIBILITY_MANIFEST_V10_CHECKSUM = "a2ccf2b315504a0ca392ea142eebb2124f8ced100aa835eae49ab3b6bd31083a";

export type VenueEligibilityGate = {
  active: boolean;
  decision: VenueEligibilityV3Decision | null;
  reasonCode: string;
  decisionId?: string;
  policyVersion?: string;
  manifestChecksum?: string;
  origin?: string;
};

type SupabaseLikeError = { code?: string | null; message?: string | null; details?: string | null };

export function isVenueEligibilitySchemaMissing(error: unknown) {
  const candidate = (error || {}) as SupabaseLikeError;
  const message = `${candidate.message || ""} ${candidate.details || ""}`.toLowerCase();
  return candidate.code === "PGRST202"
    || candidate.code === "42883"
    || candidate.code === "42P01"
    || message.includes("could not find the function public.venue_eligibility_")
    || message.includes("could not find the function public.filter_venue_resolution_ids")
    || message.includes("could not find the function public.create_venue_with_eligibility")
    || message.includes("relation \"public.venue_eligibility_")
    || (message.includes("venue_eligibility_decisions") && (message.includes("schema cache") || message.includes("relationship")));
}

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
  if (error && isVenueEligibilitySchemaMissing(error)) {
    return { active: false, decision: null, reasonCode: "schema_pending" } satisfies VenueEligibilityGate;
  }
  if (error) throw error;
  return gateRecord(data);
}

export async function filterEligibleVenueIds(db: SupabaseClient, venueIds: string[]) {
  if (!venueIds.length) return [];
  const { data, error } = await db.rpc("filter_venue_resolution_ids", { p_ids: [...new Set(venueIds)] });
  if (error && isVenueEligibilitySchemaMissing(error)) return [...new Set(venueIds)];
  if (error) throw error;
  return Array.isArray(data) ? data.filter((id): id is string => typeof id === "string") : [];
}

export function acquisitionEligibilityEventKey(sourceKey: string, externalId: string, assessment: VenueEligibilityV3Assessment, venueId?: string | null) {
  return `automatic:${VENUE_ELIGIBILITY_V3_POLICY_VERSION}:${venueId ? `venue:${venueId}` : `source:${sourceKey}:${externalId}`}:${assessment.decision}:${assessment.reasonCode}`;
}

export async function recordAutomaticVenueEligibility(
  db: SupabaseClient,
  input: { venueId?: string | null; sourceKey: string; externalId: string; assessment: VenueEligibilityV3Assessment },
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
      identityEvidence: input.assessment.identityEvidence,
      relevanceEvidence: input.assessment.relevanceEvidence,
      activityEvidence: input.assessment.activityEvidence,
      geographicScope: input.assessment.geographicScope,
    },
    p_policy_version: VENUE_ELIGIBILITY_V3_POLICY_VERSION,
    p_manifest_checksum: VENUE_ELIGIBILITY_MANIFEST_V10_CHECKSUM,
    p_decision_origin: "automatic_gate",
    p_event_key: acquisitionEligibilityEventKey(input.sourceKey, input.externalId, input.assessment, input.venueId),
  });
  if (error && isVenueEligibilitySchemaMissing(error)) return;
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
    p_policy_version: VENUE_ELIGIBILITY_V3_POLICY_VERSION,
    p_manifest_checksum: VENUE_ELIGIBILITY_MANIFEST_V10_CHECKSUM,
    p_decision_origin: "manual_admin_creation",
    p_event_key: `manual:${venueId}`,
  });
  if (error && isVenueEligibilitySchemaMissing(error)) return;
  if (error) throw error;
}

export async function createVenueWithEligibility<T extends Record<string, unknown>>(
  db: SupabaseClient,
  values: T,
  input: {
    sourceKey: string;
    externalId: string;
    reasonCode: string;
    evidence: Record<string, unknown>;
    decisionOrigin: "automatic_gate" | "manual_admin_creation";
    eventKey: string;
  },
) {
  const { data, error } = await db.rpc("create_venue_with_eligibility", {
    p_values: values,
    p_source_key: input.sourceKey,
    p_external_id: input.externalId,
    p_reason_code: input.reasonCode,
    p_evidence: input.evidence,
    p_policy_version: VENUE_ELIGIBILITY_V3_POLICY_VERSION,
    p_manifest_checksum: VENUE_ELIGIBILITY_MANIFEST_V10_CHECKSUM,
    p_decision_origin: input.decisionOrigin,
    p_event_key: input.eventKey,
  });
  if (!error) return data as T & { id: string };
  if (!isVenueEligibilitySchemaMissing(error)) throw error;

  // Deployment compatibility only: a reviewed application build may briefly
  // execute before 202612010003 reaches the target database. Once the RPC and
  // trigger exist, every Venue creation is atomic and DB-enforced.
  const { data: created, error: createError } = await db.from("venues").insert(values).select("*").single();
  if (createError || !created) throw createError || new Error("Venue could not be created");
  if (input.decisionOrigin === "manual_admin_creation") {
    await recordManualVenueEligibility(db, created.id, input.sourceKey, input.externalId);
  } else {
    await recordAutomaticVenueEligibility(db, {
      venueId: created.id,
      sourceKey: input.sourceKey,
      externalId: input.externalId,
      assessment: {
        decision: "keep",
        reasonCode: input.reasonCode as VenueEligibilityV3Assessment["reasonCode"],
        confidence: typeof input.evidence.confidence === "string" ? input.evidence.confidence as VenueEligibilityV3Assessment["confidence"] : "high",
        facilityCategory: typeof input.evidence.facilityCategory === "string" ? input.evidence.facilityCategory as VenueEligibilityV3Assessment["facilityCategory"] : "other",
        matchedClassIds: Array.isArray(input.evidence.matchedClassIds) ? input.evidence.matchedClassIds.filter((value): value is string => typeof value === "string") : [],
        evidenceUrls: Array.isArray(input.evidence.evidenceUrls) ? input.evidence.evidenceUrls.filter((value): value is string => typeof value === "string") : [],
        hasRelations: input.evidence.hasRelations === true,
        relationStateComplete: input.evidence.relationStateComplete === true,
        identityEvidence: "missing",
        relevanceEvidence: "missing",
        activityEvidence: "missing",
        geographicScope: "unknown",
      },
    });
  }
  return created as T & { id: string };
}

export async function evaluateVenueAcquisitionEligibility(
  db: SupabaseClient,
  input: VenueEligibilityV3Input & { venueId?: string | null; sourceKey: string; externalId: string },
) {
  const existing = await getVenueEligibilityGate(db, input);
  if (!existing.active) return { allowed: true, gate: existing, assessment: null as VenueEligibilityV3Assessment | null };
  if (existing.decision && existing.reasonCode !== "unclassified") {
    return { allowed: existing.decision === "keep", gate: existing, assessment: null as VenueEligibilityV3Assessment | null };
  }

  const assessment = assessVenueEligibilityV3(input);
  await recordAutomaticVenueEligibility(db, { venueId: input.venueId, sourceKey: input.sourceKey, externalId: input.externalId, assessment });
  return {
    allowed: assessment.decision === "keep",
    gate: { active: true, decision: assessment.decision, reasonCode: assessment.reasonCode } satisfies VenueEligibilityGate,
    assessment,
  };
}
