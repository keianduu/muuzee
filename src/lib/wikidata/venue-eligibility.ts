export const VENUE_ELIGIBILITY_POLICY_VERSION = "2026-12-01.1";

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
    "Q5465500", // food museum
    "Q65611482", // fossil museum
    "Q16761700", // nature center
    "Q18411786", // visitor center
  ]),
  policyDependent: new Set([
    "Q123124127", // defunct museum
  ]),
} as const;

export const VENUE_ELIGIBILITY_OVERRIDES = new Map([
  ["Q11224217", {
    decision: "exclude" as const,
    reasonCode: "official_non_art_evidence" as const,
    evidenceUrls: ["https://wwzoo.jp/whats-wwzoo/", "https://okazaki-kanko.jp/point/433"],
  }],
]);

export type VenueEligibilityDecision = "keep" | "exclude" | "review";

export type VenueRelationCounts = {
  collectionHoldings: number;
  workPresentations: number;
  workCandidates: number;
  exhibitionOccurrences: number;
  mediaAssets: number;
  personalActions: number;
};

export type VenueEligibilityInput = {
  qids: string[];
  directTypeIds: string[];
  discoveryRootIds: string[];
  relationCounts?: Partial<VenueRelationCounts>;
};

export type VenueEligibilityAssessment = {
  decision: VenueEligibilityDecision;
  confidence: "high" | "medium" | "low";
  reasonCode:
    | "art_class"
    | "non_art_class"
    | "non_art_with_relations"
    | "official_non_art_evidence"
    | "historical_policy"
    | "broad_discovery_only"
    | "missing_wikidata_evidence";
  matchedClassIds: string[];
  hasRelations: boolean;
  evidenceUrls: string[];
};

function uniqueQids(values: string[]) {
  return [...new Set(values.filter((value) => /^Q\d+$/.test(value)))].sort();
}

export function countVenueRelations(counts: Partial<VenueRelationCounts> = {}) {
  return Object.values(counts).reduce((sum, count) => sum + (Number.isFinite(count) ? Number(count) : 0), 0);
}

export function assessVenueEligibility(input: VenueEligibilityInput): VenueEligibilityAssessment {
  const directTypeIds = uniqueQids(input.directTypeIds);
  const artMatches = directTypeIds.filter((id) => VENUE_ELIGIBILITY_CLASSES.art.has(id));
  const relationTotal = countVenueRelations(input.relationCounts);
  const hasRelations = relationTotal > 0;

  const override = uniqueQids(input.qids).map((qid) => VENUE_ELIGIBILITY_OVERRIDES.get(qid)).find(Boolean);
  if (override) {
    return {
      decision: hasRelations ? "review" : override.decision,
      confidence: hasRelations ? "medium" : "high",
      reasonCode: hasRelations ? "non_art_with_relations" : override.reasonCode,
      matchedClassIds: [],
      hasRelations,
      evidenceUrls: override.evidenceUrls,
    };
  }

  if (artMatches.length) {
    return { decision: "keep", confidence: "high", reasonCode: "art_class", matchedClassIds: artMatches, hasRelations, evidenceUrls: [] };
  }

  const policyMatches = directTypeIds.filter((id) => VENUE_ELIGIBILITY_CLASSES.policyDependent.has(id));
  if (policyMatches.length) {
    return { decision: "review", confidence: "medium", reasonCode: "historical_policy", matchedClassIds: policyMatches, hasRelations, evidenceUrls: [] };
  }

  const nonArtMatches = directTypeIds.filter((id) => VENUE_ELIGIBILITY_CLASSES.clearNonArt.has(id));
  if (nonArtMatches.length) {
    return {
      decision: hasRelations ? "review" : "exclude",
      confidence: hasRelations ? "medium" : "high",
      reasonCode: hasRelations ? "non_art_with_relations" : "non_art_class",
      matchedClassIds: nonArtMatches,
      hasRelations,
      evidenceUrls: [],
    };
  }

  if (input.qids.length === 0 || directTypeIds.length === 0) {
    return { decision: "review", confidence: "low", reasonCode: "missing_wikidata_evidence", matchedClassIds: [], hasRelations, evidenceUrls: [] };
  }

  return { decision: "review", confidence: "low", reasonCode: "broad_discovery_only", matchedClassIds: [], hasRelations, evidenceUrls: [] };
}

export function canAutoAcquireVenue(input: VenueEligibilityInput) {
  const assessment = assessVenueEligibility(input);
  return { allowed: assessment.decision === "keep", assessment };
}
