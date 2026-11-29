const CREATOR_ROLE_PATTERNS = [
  /^artist$/i,
  /^artist and /i,
  /^maker$/i,
  /^designer$/i,
  /^architect$/i,
  /^illustrator$/i,
  /^engraver$/i,
  /^etcher$/i,
  /^lithographer$/i,
  /^draftsman$/i,
  /^draughtsman$/i,
  /^printmaker$/i,
  /^photographer$/i,
  /^calligrapher$/i,
  /^decorator$/i,
  /^modeler$/i,
  /^armorer$/i,
  /^enameler$/i,
  /^fittings maker$/i,
  /^block cutter$/i,
  /^gunsmith$/i,
  /^woodcutter$/i,
  /^goldsmith$/i,
  /^silversmith$/i,
  /^collaborator$/i,
  /^swordsmith$/i,
  /^inscriber$/i,
  /^illuminator$/i,
  /^barrelsmith$/i,
  /^sword maker$/i,
  /^mount maker$/i,
  /^hilt maker$/i,
  /^inlayer$/i,
  /^stock polisher$/i,
  /^carver$/i,
  /^bladesmith$/i,
  /^stock maker$/i,
  /^lacquer worker$/i,
  /^typographer$/i,
];

const NON_CREATOR_ROLE_PATTERNS = [
  /^publisher$/i,
  /^printer$/i,
  /^sitter$/i,
  /^subject(?: of book)?$/i,
  /^person in photograph$/i,
  /^former attribution$/i,
  /^editor$/i,
  /^translator$/i,
  /^dedicatee$/i,
  /^correspondent$/i,
  /^patron$/i,
  /^collector$/i,
  /^retailer$/i,
  /^department store$/i,
  /^purveyor$/i,
  /^source$/i,
  /^photo source$/i,
  /^photographer and photo source$/i,
  /^manufacturer$/i,
  /^manufactory$/i,
  /^factory$/i,
  /^factory owner$/i,
  /^factory director$/i,
  /^workshop director$/i,
  /^founder$/i,
  /^entrepreneur$/i,
  /^patentee$/i,
];

const ARTIST_LABEL_PATTERN = /(?:artist|painter|sculptor|photograph|printmaker|illustrator|engraver|etcher|lithograph|designer|architect|calligraph|draftsman|draughtsman|ceramic|potter|goldsmith|silversmith|weaver|textile|woodcarver|carver|armorer|gunsmith|swordsmith|visual art|fine art|工芸|美術|画家|彫刻|写真家|版画|書家|建築家|陶芸|芸術家)/i;
const COLLECTIVE_LABEL_PATTERN = /(?:artist collective|art collective|artists'? group|design studio|architecture firm|workshop|atelier|collective|美術家集団|芸術家集団|工房)/i;

function normalized(value) {
  return String(value || "").normalize("NFKC").trim();
}

export function classifyMetCreatorRole(role) {
  const value = normalized(role);
  if (!value) return "ambiguous";
  if (CREATOR_ROLE_PATTERNS.some((pattern) => pattern.test(value))) return "creator";
  if (NON_CREATOR_ROLE_PATTERNS.some((pattern) => pattern.test(value))) return "non_creator";
  return "ambiguous";
}

export function buildUnambiguousAuthorityMap(bindings, externalId) {
  const candidates = new Map();
  for (const binding of bindings || []) {
    const id = externalId(binding);
    const qid = String(binding.item?.value || "").match(/Q\d+/)?.[0] || null;
    if (!id || !qid) continue;
    const values = candidates.get(id) || new Set();
    values.add(qid);
    candidates.set(id, values);
  }
  const resolved = new Map();
  const ambiguous = new Map();
  for (const [id, qids] of candidates) {
    if (qids.size === 1) resolved.set(id, [...qids][0]);
    else ambiguous.set(id, [...qids].sort((left, right) => left.localeCompare(right, "en", { numeric: true })));
  }
  return { resolved, ambiguous };
}

export function authorityIdCollisions(artists) {
  const owners = new Map();
  for (const artist of artists || []) {
    for (const [authority, raw] of Object.entries(artist.identifiers || {})) {
      const value = normalized(raw);
      if (!value) continue;
      const key = `${authority}:${value}`;
      const qids = owners.get(key) || new Set();
      qids.add(artist.qid);
      owners.set(key, qids);
    }
  }
  return [...owners]
    .filter(([, qids]) => qids.size > 1)
    .map(([authorityId, qids]) => ({ authorityId, qids: [...qids].sort((left, right) => left.localeCompare(right, "en", { numeric: true })) }))
    .sort((left, right) => left.authorityId.localeCompare(right.authorityId));
}

function labels(values) {
  return (values || []).map((value) => normalized(value.label || value)).filter(Boolean);
}

export function classifyArtistEligibility(input) {
  const creatorRoles = (input.sourceRoles || []).filter((role) => role.classification === "creator");
  const nonCreatorRoles = (input.sourceRoles || []).filter((role) => role.classification === "non_creator");
  const ambiguousRoles = (input.sourceRoles || []).filter((role) => role.classification === "ambiguous");
  const instanceLabels = labels(input.instanceOf);
  const occupationLabels = labels(input.occupations);
  const fieldLabels = labels(input.fieldsOfWork);
  const human = (input.instanceOf || []).some((value) => value.id === "Q5") || instanceLabels.some((value) => /^human$/i.test(value));
  const artistClassification = [...occupationLabels, ...fieldLabels].some((value) => ARTIST_LABEL_PATTERN.test(value));
  const collective = [...instanceLabels, ...occupationLabels].some((value) => COLLECTIVE_LABEL_PATTERN.test(value));
  const reasons = [];

  if (input.missing) return { status: "ineligible", reasonCode: "missing_entity", reasons: ["Wikidata entity is missing"] };
  if (input.redirected) return { status: "review", reasonCode: "redirected_qid", reasons: [`QID redirects to ${input.canonicalQid}`] };
  if (collective || (!human && instanceLabels.length)) {
    return {
      status: "review",
      reasonCode: collective ? "collective_policy_unresolved" : "non_human_entity",
      reasons: [collective ? "Artist collective/workshop policy is not yet explicit" : `Non-human instance: ${instanceLabels.join(", ")}`],
    };
  }
  if (creatorRoles.length && (human || artistClassification || !instanceLabels.length)) {
    reasons.push("Official source records a creator/Artist role");
    if (artistClassification) reasons.push("Wikidata occupation/field supports visual-creator identity");
    if ((input.authorityCollisions || []).length) {
      reasons.push("Conflicting auxiliary authority ID is recorded but is not used to override the exact source QID");
    }
    return {
      status: "eligible",
      reasonCode: (input.authorityCollisions || []).length ? "official_creator_role_authority_collision" : "official_creator_role",
      reasons,
    };
  }
  if (artistClassification && (human || !instanceLabels.length)) {
    return { status: "eligible", reasonCode: "wikidata_artist_classification", reasons: ["Wikidata occupation/field supports visual-creator identity"] };
  }
  if (nonCreatorRoles.length && !creatorRoles.length) {
    return { status: "ineligible", reasonCode: "non_creator_role_only", reasons: ["Only non-creator source roles were found"] };
  }
  if ((input.authorityCollisions || []).length) {
    return { status: "review", reasonCode: "authority_collision", reasons: ["External authority ID maps to multiple QIDs and no independent creator role establishes identity"] };
  }
  if (ambiguousRoles.length || (!creatorRoles.length && !artistClassification)) {
    return { status: "review", reasonCode: "insufficient_artist_evidence", reasons: ["Artist eligibility is not established by source role or Wikidata classification"] };
  }
  return { status: "review", reasonCode: "unresolved_identity", reasons: ["Identity requires review"] };
}

export function summarizeEligibilityAudit(records) {
  const summary = { total: records.length, eligible: 0, review: 0, ineligible: 0, redirects: 0, authorityCollisions: 0, reasonCodes: {} };
  for (const record of records) {
    summary[record.status] += 1;
    if (record.redirected) summary.redirects += 1;
    if ((record.authorityCollisions || []).length) summary.authorityCollisions += 1;
    summary.reasonCodes[record.reasonCode] = (summary.reasonCodes[record.reasonCode] || 0) + 1;
  }
  summary.reasonCodes = Object.fromEntries(Object.entries(summary.reasonCodes).sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])));
  return summary;
}
