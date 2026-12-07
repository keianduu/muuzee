import type { WikidataVenueCandidate } from "@/lib/wikidata/types";

const HUMAN_ENTITY_ID = "Q5";
const CLEAR_LOCATION_CONFLICT_KM = 100;

type VenueIdentityInput = {
  name: string;
  nameEn?: string | null;
  officialUrl?: string | null;
  latitude?: number | null;
  longitude?: number | null;
};

type EntityClaim = { mainsnak?: { datavalue?: { value?: unknown } } };

function normalizedName(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");
}

function entityIds(raw: unknown, property: string) {
  const claims = raw && typeof raw === "object" && "claims" in raw
    ? (raw as { claims?: Record<string, EntityClaim[]> }).claims
    : undefined;
  return (claims?.[property] || []).flatMap((claim) => {
    const value = claim.mainsnak?.datavalue?.value;
    return value && typeof value === "object" && "id" in value ? [String((value as { id: unknown }).id)] : [];
  });
}

function comparableHost(value: string | null | undefined) {
  if (!value) return null;
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

function namesAlign(canonical: string[], provider: string[]) {
  const canonicalNames = canonical.map(normalizedName).filter((value) => value.length >= 4);
  const providerNames = provider.map(normalizedName).filter((value) => value.length >= 4);
  return canonicalNames.some((left) => providerNames.some((right) => (
    left === right || (Math.min(left.length, right.length) >= 8 && (left.includes(right) || right.includes(left)))
  )));
}

function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number) {
  const radians = (value: number) => value * Math.PI / 180;
  const dLat = radians(bLat - aLat);
  const dLon = radians(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(radians(aLat)) * Math.cos(radians(bLat)) * Math.sin(dLon / 2) ** 2;
  return 6_371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export class VenueImageIdentityMismatchError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super("Venue image identity requires review. Provider details were suppressed.");
    this.name = "VenueImageIdentityMismatchError";
    this.reason = reason;
  }
}

export function validateVenueImageIdentity(
  venue: VenueIdentityInput,
  entity: WikidataVenueCandidate,
) {
  const instanceOfIds = entityIds(entity.raw, "P31");
  if (instanceOfIds.includes(HUMAN_ENTITY_ID)) {
    return { valid: false as const, reason: "human_identity", signals: [] as string[] };
  }

  const nameMatch = namesAlign(
    [venue.name, venue.nameEn || ""],
    [entity.labelJa || "", entity.labelEn || "", ...entity.aliases],
  );
  const venueHost = comparableHost(venue.officialUrl);
  const entityHost = comparableHost(entity.officialUrl);
  const domainMatch = Boolean(venueHost && entityHost && venueHost === entityHost);
  const hasCoordinates = [venue.latitude, venue.longitude, entity.latitude, entity.longitude]
    .every((value) => typeof value === "number");
  const locationDistanceKm = hasCoordinates
    ? distanceKm(venue.latitude!, venue.longitude!, entity.latitude!, entity.longitude!)
    : null;
  const locationMatch = locationDistanceKm != null && locationDistanceKm <= CLEAR_LOCATION_CONFLICT_KM;

  if (locationDistanceKm != null && locationDistanceKm > CLEAR_LOCATION_CONFLICT_KM) {
    return { valid: false as const, reason: "location_conflict", signals: [] as string[], locationDistanceKm };
  }
  if (venueHost && entityHost && venueHost !== entityHost && !nameMatch && !locationMatch) {
    return { valid: false as const, reason: "official_domain_conflict", signals: [] as string[] };
  }

  const signals = [nameMatch ? "name_or_alias" : null, domainMatch ? "official_domain" : null, locationMatch ? "location" : null]
    .filter((value): value is string => Boolean(value));
  if (!signals.length) {
    return { valid: false as const, reason: "identity_evidence_missing", signals };
  }
  return { valid: true as const, reason: "identity_aligned", signals, locationDistanceKm };
}
