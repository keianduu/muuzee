export const VENUE_ELIGIBILITY_POLICY_VERSION = "2026-12-01.2";

export const VENUE_ELIGIBILITY_CLASSES = {
  art: new Set([
    "Q1007870", // art gallery
    "Q207694", // art museum
    "Q3329412", // archaeological museum; also an art-museum subclass
    "Q133269026", // treasure museum; art-museum subclass
    "Q25964553", // ceramic art museum
    "Q108860927", // contemporary art museum
    "Q11341528", // manga / anime museum; art-museum subclass
    "Q126195053", // sculpture museum; art-museum subclass
    "Q1200701", // design museum
    "Q3196771", // fine-arts museum
    "Q111889841", // university art museum
    "Q1575307", // craft museum
    "Q25183395", // textile museum
    "Q132718497", // calligraphy museum
    "Q11606865", // picture-book museum
    "Q26944969", // photography museum
    "Q26945165", // architecture museum
  ]),
  clearNonArt: new Set([
    "Q43501", // zoo
    "Q2281788", // aquarium
    "Q2416723", // theme park
    "Q588140", // science museum
    "Q1970365", // natural history museum
    "Q18704634", // railway museum
    "Q2772772", // military museum
    "Q1863818", // maritime museum
    "Q819426", // mining museum
    "Q2398990", // science and technology museum
    "Q17000324", // sports museum
    "Q787934", // automobile museum
    "Q4828724", // aviation museum
    "Q11549301", // waterworks museum
    "Q5465500", // food museum; mixed cultural evidence must use a review override
    "Q65611482", // fossil museum
    "Q16761700", // nature center
    "Q18411786", // visitor center
    "Q26958661", // naval museum
    "Q123124989", // sake museum
    "Q19890860", // agricultural museum
    "Q26958712", // astronomy museum
    "Q3329663", // medical museum
    "Q2516357", // transport museum
    "Q26959023", // pharmaceutical museum
    "Q16143815", // tsunami memorial
    "Q26958726", // geology museum
  ]),
  policyDependent: new Set([
    "Q123124127", // defunct museum
  ]),
} as const;

type VenueEligibilityOverride = {
  decision: "keep" | "exclude" | "review";
  reasonCode: "official_art_evidence" | "official_non_art_evidence" | "mixed_cultural_evidence";
  evidenceUrls: string[];
};

export const VENUE_ELIGIBILITY_OVERRIDES = new Map<string, VenueEligibilityOverride>([
  ["Q11224217", {
    decision: "exclude",
    reasonCode: "official_non_art_evidence",
    evidenceUrls: ["https://wwzoo.jp/whats-wwzoo/", "https://okazaki-kanko.jp/point/433"],
  }],
  ["Q653433", {
    decision: "keep",
    reasonCode: "official_art_evidence",
    evidenceUrls: ["https://www.tnm.jp/modules/r_exhibition/?controller=hall&hid=12"],
  }],
  ["Q104721114", {
    decision: "review",
    reasonCode: "mixed_cultural_evidence",
    evidenceUrls: [
      "https://kyogashi.co.jp/shiryoukan/",
      "https://kyogashi.co.jp/sm/shiryoukan/s_02.php",
    ],
  }],
]);

export type VenueEligibilityDecision = "keep" | "exclude" | "review";

export type VenueRelationCounts = Record<string, number | null | undefined>;

export type VenueEligibilityInput = {
  qids: string[];
  directTypeIds: string[];
  discoveryRootIds: string[];
  relationCounts?: VenueRelationCounts;
  relationCountsComplete?: boolean;
};

export type VenueEligibilityAssessment = {
  decision: VenueEligibilityDecision;
  confidence: "high" | "medium" | "low";
  reasonCode:
    | "art_class"
    | "non_art_class"
    | "non_art_with_relations"
    | "official_art_evidence"
    | "official_non_art_evidence"
    | "mixed_cultural_evidence"
    | "conflicting_identity_evidence"
    | "unknown_relation_state"
    | "historical_policy"
    | "broad_discovery_only"
    | "missing_wikidata_evidence";
  matchedClassIds: string[];
  hasRelations: boolean;
  relationStateComplete: boolean;
  evidenceUrls: string[];
};

function uniqueQids(values: string[]) {
  return [...new Set(values.filter((value) => /^Q\d+$/.test(value)))].sort();
}

export function summarizeVenueRelations(
  counts: VenueRelationCounts = {},
  explicitlyComplete = false,
) {
  const values = Object.values(counts);
  const valid = values.every((count) => typeof count === "number" && Number.isFinite(count) && count >= 0);
  return {
    total: valid ? values.reduce<number>((sum, count) => sum + Number(count), 0) : 0,
    complete: explicitlyComplete && valid,
  };
}

export function countVenueRelations(counts: VenueRelationCounts = {}) {
  return summarizeVenueRelations(counts, true).total;
}

function reviewForUnsafeExclusion(
  relationState: ReturnType<typeof summarizeVenueRelations>,
  matchedClassIds: string[],
  evidenceUrls: string[],
): VenueEligibilityAssessment | null {
  if (relationState.total > 0) {
    return {
      decision: "review",
      confidence: "medium",
      reasonCode: "non_art_with_relations",
      matchedClassIds,
      hasRelations: true,
      relationStateComplete: relationState.complete,
      evidenceUrls,
    };
  }
  if (!relationState.complete) {
    return {
      decision: "review",
      confidence: "low",
      reasonCode: "unknown_relation_state",
      matchedClassIds,
      hasRelations: false,
      relationStateComplete: false,
      evidenceUrls,
    };
  }
  return null;
}

export function assessVenueEligibility(input: VenueEligibilityInput): VenueEligibilityAssessment {
  const directTypeIds = uniqueQids(input.directTypeIds);
  const artMatches = directTypeIds.filter((id) => VENUE_ELIGIBILITY_CLASSES.art.has(id));
  const relationState = summarizeVenueRelations(input.relationCounts, input.relationCountsComplete);
  const hasRelations = relationState.total > 0;
  const overrides = uniqueQids(input.qids)
    .map((qid) => VENUE_ELIGIBILITY_OVERRIDES.get(qid))
    .filter((override): override is VenueEligibilityOverride => Boolean(override));
  const overrideDecisions = new Set(overrides.map((override) => override.decision));
  const evidenceUrls = [...new Set(overrides.flatMap((override) => override.evidenceUrls))];

  if (overrideDecisions.size > 1 || (artMatches.length > 0 && overrideDecisions.has("exclude"))) {
    return {
      decision: "review",
      confidence: "medium",
      reasonCode: "conflicting_identity_evidence",
      matchedClassIds: artMatches,
      hasRelations,
      relationStateComplete: relationState.complete,
      evidenceUrls,
    };
  }

  const override = overrides[0];
  if (override?.decision === "review") {
    return {
      decision: "review",
      confidence: "medium",
      reasonCode: override.reasonCode,
      matchedClassIds: artMatches,
      hasRelations,
      relationStateComplete: relationState.complete,
      evidenceUrls,
    };
  }
  if (override?.decision === "keep") {
    return {
      decision: "keep",
      confidence: "high",
      reasonCode: override.reasonCode,
      matchedClassIds: artMatches,
      hasRelations,
      relationStateComplete: relationState.complete,
      evidenceUrls,
    };
  }
  if (override?.decision === "exclude") {
    const safetyReview = reviewForUnsafeExclusion(relationState, [], evidenceUrls);
    if (safetyReview) return safetyReview;
    return {
      decision: "exclude",
      confidence: "high",
      reasonCode: override.reasonCode,
      matchedClassIds: [],
      hasRelations: false,
      relationStateComplete: true,
      evidenceUrls,
    };
  }

  if (artMatches.length) {
    return {
      decision: "keep",
      confidence: "high",
      reasonCode: "art_class",
      matchedClassIds: artMatches,
      hasRelations,
      relationStateComplete: relationState.complete,
      evidenceUrls: [],
    };
  }

  const policyMatches = directTypeIds.filter((id) => VENUE_ELIGIBILITY_CLASSES.policyDependent.has(id));
  if (policyMatches.length) {
    return {
      decision: "review",
      confidence: "medium",
      reasonCode: "historical_policy",
      matchedClassIds: policyMatches,
      hasRelations,
      relationStateComplete: relationState.complete,
      evidenceUrls: [],
    };
  }

  const nonArtMatches = directTypeIds.filter((id) => VENUE_ELIGIBILITY_CLASSES.clearNonArt.has(id));
  if (nonArtMatches.length) {
    const safetyReview = reviewForUnsafeExclusion(relationState, nonArtMatches, []);
    if (safetyReview) return safetyReview;
    return {
      decision: "exclude",
      confidence: "high",
      reasonCode: "non_art_class",
      matchedClassIds: nonArtMatches,
      hasRelations: false,
      relationStateComplete: true,
      evidenceUrls: [],
    };
  }

  if (input.qids.length === 0 || directTypeIds.length === 0) {
    return {
      decision: "review",
      confidence: "low",
      reasonCode: "missing_wikidata_evidence",
      matchedClassIds: [],
      hasRelations,
      relationStateComplete: relationState.complete,
      evidenceUrls: [],
    };
  }

  return {
    decision: "review",
    confidence: "low",
    reasonCode: "broad_discovery_only",
    matchedClassIds: [],
    hasRelations,
    relationStateComplete: relationState.complete,
    evidenceUrls: [],
  };
}

export function canAutoAcquireVenue(input: VenueEligibilityInput) {
  const assessment = assessVenueEligibility(input);
  return { allowed: assessment.decision === "keep", assessment };
}
