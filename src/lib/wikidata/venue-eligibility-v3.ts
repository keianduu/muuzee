export const VENUE_ELIGIBILITY_V3_POLICY_VERSION = "2026-12-01.3-proposal";

export type VenueEligibilityV3Decision = "keep" | "exclude" | "review";
export type VenueEligibilityV3Confidence = "high" | "medium" | "low";
export type VenueEligibilityV3EvidenceStrength = "official_facility" | "official_registry" | "wikidata_saved_payload" | "missing";
export type VenueEligibilityV3Category =
  | "art_museum"
  | "contemporary_art"
  | "gallery"
  | "craft_design"
  | "photography"
  | "sculpture"
  | "treasure_hall"
  | "archaeology_history"
  | "religious"
  | "restaurant_commercial"
  | "historical_closed"
  | "mixed_cultural"
  | "other";

export type VenueEligibilityV3RelationCounts = Record<string, number | null | undefined>;

export type VenueEligibilityV3Input = {
  qids: string[];
  directTypeIds: string[];
  discoveryRootIds: string[];
  countryCode?: string | null;
  relationCounts?: VenueEligibilityV3RelationCounts;
  relationCountsComplete?: boolean;
  humanOverride?: {
    decision: VenueEligibilityV3Decision;
    evidenceUrls: string[];
  } | null;
  officialArtEvidence?: {
    evidenceUrls: string[];
    matchBasis: "qid" | "normalized_name" | "official_domain";
  } | null;
  facilityEvidence?: {
    identityResult: "confirmed" | "umbrella_or_non_facility" | "mismatch" | "uncertain";
    relevanceResult: "eligible" | "tourism_attraction" | "ineligible" | "uncertain";
    activityResult: "active" | "temporary_closed" | "closed" | "ended" | "unknown";
    evidenceUrls: string[];
  } | null;
};

export type VenueEligibilityV3ReasonCode =
  | "core_art_class"
  | "official_art_evidence"
  | "official_non_art_evidence"
  | "explicit_human_override"
  | "mixed_class_conflict"
  | "boundary_category_requires_evidence"
  | "historical_policy"
  | "non_art_class"
  | "non_art_with_relations"
  | "unknown_relation_state"
  | "overseas_curated_seed"
  | "overseas_outside_curated_scope"
  | "unknown_geographic_scope"
  | "broad_discovery_only"
  | "missing_wikidata_evidence"
  | "facility_identity_unresolved"
  | "non_facility_or_umbrella"
  | "tourism_attraction_or_ineligible"
  | "permanent_closure"
  | "activity_ended"
  | "current_operation_unconfirmed";

export type VenueEligibilityV3Assessment = {
  decision: VenueEligibilityV3Decision;
  confidence: VenueEligibilityV3Confidence;
  reasonCode: VenueEligibilityV3ReasonCode;
  facilityCategory: VenueEligibilityV3Category;
  matchedClassIds: string[];
  hasRelations: boolean;
  relationStateComplete: boolean;
  evidenceUrls: string[];
  identityEvidence: VenueEligibilityV3EvidenceStrength;
  relevanceEvidence: VenueEligibilityV3EvidenceStrength;
  activityEvidence: VenueEligibilityV3EvidenceStrength;
  geographicScope: "japan" | "overseas_curated" | "overseas_out_of_scope" | "unknown";
};

const CORE_ART_CLASSES = new Map<string, VenueEligibilityV3Category>([
  ["Q207694", "art_museum"],
  ["Q3196771", "art_museum"],
  ["Q108860927", "contemporary_art"],
  ["Q97662266", "contemporary_art"],
  ["Q1007870", "gallery"],
  ["Q25964553", "craft_design"],
  ["Q1575307", "craft_design"],
  ["Q25183395", "craft_design"],
  ["Q1200701", "craft_design"],
  ["Q132718497", "craft_design"],
  ["Q111889841", "art_museum"],
  ["Q26944969", "photography"],
  ["Q126195053", "sculpture"],
  ["Q1759852", "sculpture"],
  ["Q61891263", "art_museum"],
]);

const BOUNDARY_CLASSES = new Map<string, VenueEligibilityV3Category>([
  ["Q3329412", "archaeology_history"],
  ["Q16735822", "archaeology_history"],
  ["Q25047682", "archaeology_history"],
  ["Q11425913", "archaeology_history"],
  ["Q133269026", "treasure_hall"],
  ["Q92755865", "religious"],
  ["Q123124127", "historical_closed"],
  ["Q2087181", "historical_closed"],
  ["Q10624527", "mixed_cultural"],
  ["Q4409567", "mixed_cultural"],
  ["Q33506", "mixed_cultural"],
  ["Q11341528", "mixed_cultural"],
  ["Q11606865", "mixed_cultural"],
  ["Q26945165", "mixed_cultural"],
  ["Q866133", "mixed_cultural"],
  ["Q3867745", "mixed_cultural"],
  ["Q17431399", "mixed_cultural"],
  ["Q2327632", "mixed_cultural"],
  ["Q105725005", "mixed_cultural"],
  ["Q756102", "mixed_cultural"],
  ["Q23058156", "mixed_cultural"],
  ["Q1329623", "mixed_cultural"],
  ["Q2190251", "mixed_cultural"],
]);

const CLEAR_NON_ART_CLASSES = new Set([
  "Q43501", "Q2281788", "Q2416723", "Q588140", "Q1970365", "Q18704634",
  "Q2772772", "Q1863818", "Q819426", "Q2398990", "Q17000324", "Q787934",
  "Q4828724", "Q11549301", "Q5465500", "Q65611482", "Q16761700", "Q18411786",
  "Q26958661", "Q123124989", "Q19890860", "Q26958712", "Q3329663", "Q2516357",
  "Q26959023", "Q16143815", "Q26958726",
  // Commercial and hospitality classes observed in the current Keep population.
  "Q4830453", "Q18534542", "Q61906224", "Q11707", "Q2178435", "Q562930",
  "Q213441", "Q30022", "Q1045860", "Q22125847", "Q220695",
  // Non-art facilities observed in mixed Wikidata records.
  "Q7075", "Q1662089", "Q1865249", "Q655311", "Q1060829", "Q24354",
  "Q842478", "Q77115", "Q18674739", "Q167346", "Q31855",
]);

export const CURATED_OVERSEAS_VENUE_SEEDS = new Map<string, string>([
  ["Q19675", "https://www.louvre.fr/en"],
  ["Q23402", "https://www.musee-orsay.fr/en"],
  ["Q188740", "https://www.moma.org/"],
  ["Q160236", "https://www.metmuseum.org/"],
  ["Q6373", "https://www.britishmuseum.org/"],
  ["Q180788", "https://www.nationalgallery.org.uk/"],
  ["Q193375", "https://www.tate.org.uk/visit/tate-modern"],
  ["Q160112", "https://www.museodelprado.es/en"],
  ["Q51252", "https://www.uffizi.it/en/the-uffizi"],
  ["Q190804", "https://www.rijksmuseum.nl/en"],
  ["Q224124", "https://www.vangoghmuseum.nl/en"],
]);

type OfficialOverride = {
  decision: VenueEligibilityV3Decision;
  reasonCode: "official_art_evidence" | "official_non_art_evidence";
  category: VenueEligibilityV3Category;
  evidenceUrls: string[];
};

const OFFICIAL_OVERRIDES = new Map<string, OfficialOverride>([
  ["Q653433", {
    decision: "keep",
    reasonCode: "official_art_evidence",
    category: "art_museum",
    evidenceUrls: ["https://www.tnm.jp/modules/r_exhibition/?controller=hall&hid=12"],
  }],
  ["Q11224217", {
    decision: "exclude",
    reasonCode: "official_non_art_evidence",
    category: "other",
    evidenceUrls: ["https://wwzoo.jp/whats-wwzoo/", "https://okazaki-kanko.jp/point/433"],
  }],
  ["Q18337304", {
    decision: "exclude",
    reasonCode: "official_non_art_evidence",
    category: "restaurant_commercial",
    evidenceUrls: ["https://chikuyoutei.co.jp/", "https://www.chikuyotei.com/index.html"],
  }],
]);

function qids(values: string[]) {
  return [...new Set(values.filter((value) => /^Q\d+$/.test(value)))].sort();
}

function relationState(counts: VenueEligibilityV3RelationCounts = {}, explicitlyComplete = false) {
  const values = Object.values(counts);
  const valid = values.every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0);
  return {
    total: valid ? values.reduce<number>((sum, value) => sum + Number(value), 0) : 0,
    complete: explicitlyComplete && valid,
  };
}

function categoryFor(classes: string[], fallback: VenueEligibilityV3Category = "other") {
  for (const id of classes) {
    const category = CORE_ART_CLASSES.get(id) || BOUNDARY_CLASSES.get(id);
    if (category) return category;
  }
  return fallback;
}

function evidenceStrength(urls: string[]): VenueEligibilityV3EvidenceStrength {
  return urls.length ? "official_facility" : "wikidata_saved_payload";
}

function assessment(
  input: VenueEligibilityV3Input,
  values: Pick<VenueEligibilityV3Assessment, "decision" | "confidence" | "reasonCode" | "facilityCategory" | "matchedClassIds" | "evidenceUrls" | "geographicScope">,
): VenueEligibilityV3Assessment {
  const relations = relationState(input.relationCounts, input.relationCountsComplete);
  const evidence = evidenceStrength(values.evidenceUrls);
  return {
    ...values,
    hasRelations: relations.total > 0,
    relationStateComplete: relations.complete,
    identityEvidence: input.qids.length ? evidence : "missing",
    relevanceEvidence: evidence,
    activityEvidence: values.decision === "keep" ? evidence : "missing",
  };
}

function safeExclusion(
  input: VenueEligibilityV3Input,
  values: Pick<VenueEligibilityV3Assessment, "confidence" | "reasonCode" | "facilityCategory" | "matchedClassIds" | "evidenceUrls" | "geographicScope">,
) {
  const relations = relationState(input.relationCounts, input.relationCountsComplete);
  if (!relations.complete) {
    return assessment(input, { ...values, decision: "review", confidence: "low", reasonCode: "unknown_relation_state" });
  }
  if (relations.total > 0) {
    return assessment(input, { ...values, decision: "review", confidence: "medium", reasonCode: "non_art_with_relations" });
  }
  return assessment(input, { ...values, decision: "exclude" });
}

export function assessVenueEligibilityV3(input: VenueEligibilityV3Input): VenueEligibilityV3Assessment {
  const directTypeIds = qids(input.directTypeIds);
  const sourceQids = qids(input.qids);
  const countryCode = input.countryCode?.trim().toUpperCase() || null;
  const scope: VenueEligibilityV3Assessment["geographicScope"] = countryCode === "JP"
    ? "japan"
    : sourceQids.some((id) => CURATED_OVERSEAS_VENUE_SEEDS.has(id))
      ? "overseas_curated"
      : countryCode
        ? "overseas_out_of_scope"
        : "unknown";

  if (input.humanOverride) {
    return assessment(input, {
      decision: input.humanOverride.decision,
      confidence: "high",
      reasonCode: "explicit_human_override",
      facilityCategory: categoryFor(directTypeIds),
      matchedClassIds: directTypeIds,
      evidenceUrls: input.humanOverride.evidenceUrls,
      geographicScope: scope,
    });
  }

  const facilityEvidence = input.facilityEvidence;
  if (facilityEvidence) {
    const common = {
      decision: "review" as const,
      confidence: "high" as const,
      facilityCategory: categoryFor(directTypeIds),
      matchedClassIds: directTypeIds,
      evidenceUrls: facilityEvidence.evidenceUrls,
      geographicScope: scope,
    };
    if (facilityEvidence.identityResult === "umbrella_or_non_facility") {
      return assessment(input, { ...common, reasonCode: "non_facility_or_umbrella" });
    }
    if (facilityEvidence.identityResult !== "confirmed") {
      return assessment(input, { ...common, confidence: "low", reasonCode: "facility_identity_unresolved" });
    }
    if (facilityEvidence.relevanceResult !== "eligible") {
      return assessment(input, {
        ...common,
        confidence: facilityEvidence.relevanceResult === "uncertain" ? "low" : "high",
        reasonCode: "tourism_attraction_or_ineligible",
      });
    }
    if (facilityEvidence.activityResult === "closed") {
      return assessment(input, { ...common, reasonCode: "permanent_closure" });
    }
    if (facilityEvidence.activityResult === "ended") {
      return assessment(input, { ...common, reasonCode: "activity_ended" });
    }
    if (facilityEvidence.activityResult === "unknown") {
      return assessment(input, { ...common, confidence: "low", reasonCode: "current_operation_unconfirmed" });
    }
  }

  const officialOverrides = sourceQids.map((id) => OFFICIAL_OVERRIDES.get(id)).filter((value): value is OfficialOverride => Boolean(value));
  if (officialOverrides.length) {
    const override = officialOverrides[0];
    const base = {
      confidence: "high" as const,
      reasonCode: override.reasonCode,
      facilityCategory: override.category,
      matchedClassIds: directTypeIds,
      evidenceUrls: override.evidenceUrls,
      geographicScope: scope,
    };
    return override.decision === "exclude"
      ? safeExclusion(input, base)
      : assessment(input, { ...base, decision: override.decision });
  }

  if (scope === "unknown") {
    return assessment(input, {
      decision: "review", confidence: "low", reasonCode: "unknown_geographic_scope",
      facilityCategory: categoryFor(directTypeIds), matchedClassIds: directTypeIds, evidenceUrls: [], geographicScope: scope,
    });
  }
  if (scope === "overseas_out_of_scope") {
    return assessment(input, {
      decision: "review", confidence: "medium", reasonCode: "overseas_outside_curated_scope",
      facilityCategory: categoryFor(directTypeIds), matchedClassIds: directTypeIds, evidenceUrls: [], geographicScope: scope,
    });
  }

  const currentFacilityEvidence = facilityEvidence
    && facilityEvidence.identityResult === "confirmed"
    && facilityEvidence.relevanceResult === "eligible"
    && new Set(["active", "temporary_closed"]).has(facilityEvidence.activityResult)
    && facilityEvidence.evidenceUrls.length
    ? facilityEvidence.evidenceUrls
    : null;
  if (scope === "japan" && (currentFacilityEvidence || input.officialArtEvidence?.evidenceUrls.length)) {
    return assessment(input, {
      decision: "keep", confidence: "high", reasonCode: "official_art_evidence",
      facilityCategory: categoryFor(directTypeIds, "art_museum"), matchedClassIds: directTypeIds,
      evidenceUrls: currentFacilityEvidence || input.officialArtEvidence?.evidenceUrls || [], geographicScope: scope,
    });
  }

  const coreMatches = directTypeIds.filter((id) => CORE_ART_CLASSES.has(id));
  const boundaryMatches = directTypeIds.filter((id) => BOUNDARY_CLASSES.has(id));
  const nonArtMatches = directTypeIds.filter((id) => CLEAR_NON_ART_CLASSES.has(id));
  const category = categoryFor([...boundaryMatches, ...coreMatches], nonArtMatches.length ? "restaurant_commercial" : "other");

  if (scope === "overseas_curated") {
    return assessment(input, {
      decision: "keep", confidence: "high", reasonCode: "overseas_curated_seed",
      facilityCategory: categoryFor(coreMatches, "art_museum"), matchedClassIds: coreMatches,
      evidenceUrls: sourceQids.map((id) => CURATED_OVERSEAS_VENUE_SEEDS.get(id)).filter((url): url is string => Boolean(url)),
      geographicScope: scope,
    });
  }

  if (coreMatches.length && (boundaryMatches.length || nonArtMatches.length)) {
    return assessment(input, {
      decision: "review", confidence: "medium", reasonCode: "mixed_class_conflict",
      facilityCategory: category, matchedClassIds: [...new Set([...coreMatches, ...boundaryMatches, ...nonArtMatches])],
      evidenceUrls: [], geographicScope: scope,
    });
  }
  if (boundaryMatches.length) {
    const reasonCode = boundaryMatches.includes("Q123124127") ? "historical_policy" : "boundary_category_requires_evidence";
    return assessment(input, {
      decision: "review", confidence: "medium", reasonCode,
      facilityCategory: category, matchedClassIds: boundaryMatches, evidenceUrls: [], geographicScope: scope,
    });
  }
  if (nonArtMatches.length) {
    return safeExclusion(input, {
      confidence: "high", reasonCode: "non_art_class", facilityCategory: category,
      matchedClassIds: nonArtMatches, evidenceUrls: [], geographicScope: scope,
    });
  }
  if (coreMatches.length) {
    return assessment(input, {
      decision: "keep", confidence: "high", reasonCode: "core_art_class",
      facilityCategory: categoryFor(coreMatches), matchedClassIds: coreMatches, evidenceUrls: [], geographicScope: scope,
    });
  }
  if (!sourceQids.length || !directTypeIds.length) {
    return assessment(input, {
      decision: "review", confidence: "low", reasonCode: "missing_wikidata_evidence",
      facilityCategory: "other", matchedClassIds: [], evidenceUrls: [], geographicScope: scope,
    });
  }
  return assessment(input, {
    decision: "review", confidence: "low", reasonCode: "broad_discovery_only",
    facilityCategory: "other", matchedClassIds: [], evidenceUrls: [], geographicScope: scope,
  });
}

export function canAutoAcquireVenueV3(input: VenueEligibilityV3Input) {
  const assessmentResult = assessVenueEligibilityV3(input);
  return { allowed: assessmentResult.decision === "keep", assessment: assessmentResult };
}
