import { interpretCommonsLicense } from "@/lib/wikimedia-commons/license-profile";
import type { SourceImageCandidateRow } from "./types";

export type ImageRightsAssessmentClass = "A" | "B" | "C" | "D";

export type ImageRightsAdvisory = {
  assessmentClass: ImageRightsAssessmentClass;
  label: string;
  reason: string;
  evidence: {
    originalSource: string | null;
    licenseIdentifier: string | null;
    licenseUrl: string | null;
    author: string | null;
    credit: string | null;
    attribution: string;
    commercialUse: string;
    modification: string;
    shareAlike: string;
    expiration: string | null;
    additionalRestrictions: string | null;
    evidenceUrl: string | null;
  };
};

/**
 * Deterministic pre-assessment for Admin triage. This never mutates the
 * authoritative rights_status and is not a legal or AI approval decision.
 */
export function assessImageCandidateRights(candidate: SourceImageCandidateRow): ImageRightsAdvisory {
  const profile = interpretCommonsLicense(candidate.license_short_name);
  const expired = Boolean(candidate.valid_until && candidate.valid_until < new Date().toISOString().slice(0, 10));
  const explicitlyUnavailable = candidate.is_active === false
    || candidate.review_status === "rejected"
    || candidate.rights_status === "rejected"
    || candidate.commercial_use === "forbidden"
    || expired
    || profile.usage === "利用不可";
  const clearlyPermissive = profile.recognized
    && profile.usage === "利用可能"
    && candidate.commercial_use !== "forbidden"
    && candidate.modification_crop !== "forbidden";
  const conditional = profile.recognized && profile.usage === "利用可能（条件付き）";

  const assessmentClass: ImageRightsAssessmentClass = explicitlyUnavailable
    ? "D"
    : clearlyPermissive
      ? "A"
      : conditional
        ? "B"
        : "C";
  const labels = {
    A: "明確な利用許諾Evidenceあり",
    B: "条件付き利用の可能性あり",
    C: "条件不明・追加調査",
    D: "利用不可",
  } as const;
  const reasons = {
    A: "認識済みLicenseが商用利用・加工を禁止していません。Human承認は別途必要です。",
    B: "帰属表示・継承・用途等の条件を満たす必要があります。",
    C: "機械可読な許諾条件だけでは判断できません。Source原文を確認してください。",
    D: expired ? "利用期限が切れています。" : "利用不可または非適格と明示された条件があります。",
  } as const;

  return {
    assessmentClass,
    label: labels[assessmentClass],
    reason: reasons[assessmentClass],
    evidence: {
      originalSource: candidate.source_type || candidate.provider,
      licenseIdentifier: candidate.license_short_name,
      licenseUrl: candidate.license_url,
      author: candidate.author,
      credit: candidate.credit,
      attribution: candidate.attribution_requirement || profile.attribution,
      commercialUse: candidate.commercial_use || profile.commercialUse,
      modification: candidate.modification_crop || profile.modification,
      shareAlike: profile.shareAlike,
      expiration: candidate.valid_until || null,
      additionalRestrictions: candidate.usage_terms || candidate.notes || null,
      evidenceUrl: candidate.source_url || null,
    },
  };
}
