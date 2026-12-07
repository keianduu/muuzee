import "server-only";

import { createHash } from "node:crypto";
import { assessImageCandidateRights } from "./image-rights-advisory";
import { IMAGE_MANAGEMENT_POLICY_VERSION } from "./image-management-transition";
import type { ImageOwnerEntity } from "./master-primary-image";
import type { SourceImageCandidateRow } from "./types";

export type CandidateRightsApprovalRow = SourceImageCandidateRow & {
  source_records: {
    exhibition_id: string | null;
    venue_id: string | null;
    artist_id: string | null;
    work_id: string | null;
  } | Array<{
    exhibition_id: string | null;
    venue_id: string | null;
    artist_id: string | null;
    work_id: string | null;
  }>;
};

const OWNER_KEYS: Record<ImageOwnerEntity, "exhibition_id" | "venue_id" | "artist_id" | "work_id"> = {
  exhibitions: "exhibition_id",
  venues: "venue_id",
  artists: "artist_id",
  works: "work_id",
};

function canonicalEvidence(candidate: SourceImageCandidateRow) {
  return {
    imageUrl: candidate.image_url,
    sourceUrl: candidate.source_url,
    provider: candidate.provider,
    stableIdentifier: candidate.stable_identifier,
    author: candidate.author,
    credit: candidate.credit,
    licenseShortName: candidate.license_short_name,
    licenseUrl: candidate.license_url,
    usageTerms: candidate.usage_terms,
    sourceType: candidate.source_type ?? null,
    commercialUse: candidate.commercial_use ?? null,
    modificationCrop: candidate.modification_crop ?? null,
    attributionRequirement: candidate.attribution_requirement ?? null,
    validUntil: candidate.valid_until ?? null,
    notes: candidate.notes ?? null,
    candidateEntityId: candidate.candidate_entity_id,
    candidateEntityLabel: candidate.candidate_entity_label,
    rightsStatus: candidate.rights_status,
    reviewStatus: candidate.review_status,
    isActive: candidate.is_active,
  };
}

export function candidateRightsEvidenceFingerprint(candidate: SourceImageCandidateRow) {
  return createHash("sha256").update(JSON.stringify(canonicalEvidence(candidate))).digest("hex");
}

export function assertBulkCandidateRightsApproval(input: {
  entity: ImageOwnerEntity;
  ownerId: string;
  policyVersion: string;
  candidates: CandidateRightsApprovalRow[];
  expectedEvidence: Array<{ candidateId: string; fingerprint: string }>;
}) {
  if (input.policyVersion !== IMAGE_MANAGEMENT_POLICY_VERSION) {
    throw new Error("Rights Policy versionが更新されています。再読み込みしてください。");
  }
  if (input.expectedEvidence.length !== input.candidates.length) {
    throw new Error("表示時のRights Evidenceを確認できません。再読み込みしてください。");
  }
  const expected = new Map(input.expectedEvidence.map((item) => [item.candidateId, item.fingerprint]));
  if (expected.size !== input.expectedEvidence.length) {
    throw new Error("Rights Evidence scopeに重複があります。");
  }
  const ownerKey = OWNER_KEYS[input.entity];
  const fingerprints: Record<string, string> = {};
  for (const candidate of input.candidates) {
    const source = Array.isArray(candidate.source_records) ? candidate.source_records[0] : candidate.source_records;
    if (!source || source[ownerKey] !== input.ownerId) {
      throw new Error("Candidate ownershipが一致しません。");
    }
    if (!candidate.is_active || candidate.review_status === "rejected" || candidate.rights_status === "rejected") {
      throw new Error("非activeまたは非採用Candidateは一括承認できません。");
    }
    if (/identity_mismatch/i.test(candidate.notes || "")) {
      throw new Error("Identity要確認Candidateは一括承認できません。");
    }
    const advisory = assessImageCandidateRights(candidate);
    if (advisory.assessmentClass !== "A") {
      throw new Error("A判定以外のCandidateは一括承認できません。");
    }
    if (!candidate.source_url || !candidate.license_short_name || !candidate.license_url) {
      throw new Error("現在のLicense Evidenceが不足しています。");
    }
    const fingerprint = candidateRightsEvidenceFingerprint(candidate);
    if (expected.get(candidate.id) !== fingerprint) {
      throw new Error("Rights Evidenceが表示時から変更されています。再読み込みしてください。");
    }
    fingerprints[candidate.id] = fingerprint;
  }
  return {
    ownerId: input.ownerId,
    assessmentClass: "A",
    evidenceFingerprints: fingerprints,
    scopeSize: input.candidates.length,
    reason: "explicit_scoped_bulk_review",
  };
}
