import { describe, expect, it } from "vitest";
import {
  authorityIdCollisions,
  buildUnambiguousAuthorityMap,
  classifyArtistEligibility,
  classifyMetCreatorRole,
} from "./lib/artist-eligibility-audit.mjs";

describe("Artist eligibility audit", () => {
  it("separates creator, non-creator, and ambiguous Met roles", () => {
    expect(classifyMetCreatorRole("Artist")).toBe("creator");
    expect(classifyMetCreatorRole("Engraver")).toBe("creator");
    expect(classifyMetCreatorRole("Sitter")).toBe("non_creator");
    expect(classifyMetCreatorRole("Publisher")).toBe("non_creator");
    expect(classifyMetCreatorRole("Unknown historical role")).toBe("ambiguous");
  });

  it("does not resolve an external authority ID with multiple QIDs", () => {
    const result = buildUnambiguousAuthorityMap([
      { external: { value: "https://www.tate.org.uk/art/artists/1" }, item: { value: "http://www.wikidata.org/entity/Q1" } },
      { external: { value: "https://www.tate.org.uk/art/artists/1" }, item: { value: "http://www.wikidata.org/entity/Q2" } },
      { external: { value: "https://www.tate.org.uk/art/artists/2" }, item: { value: "http://www.wikidata.org/entity/Q3" } },
    ], (row) => row.external.value.match(/(\d+)$/)?.[1]);
    expect(result.resolved.get("1")).toBeUndefined();
    expect(result.ambiguous.get("1")).toEqual(["Q1", "Q2"]);
    expect(result.resolved.get("2")).toBe("Q3");
  });

  it("detects authority identifiers owned by different QIDs", () => {
    expect(authorityIdCollisions([
      { qid: "Q1", identifiers: { ulan: "5001" } },
      { qid: "Q2", identifiers: { ulan: "5001" } },
    ])).toEqual([{ authorityId: "ulan:5001", qids: ["Q1", "Q2"] }]);
  });

  it("accepts official creator evidence without requiring complete Wikidata classification", () => {
    expect(classifyArtistEligibility({
      sourceRoles: [{ source: "met-open-access", role: "Artist", classification: "creator" }],
      instanceOf: [], occupations: [], fieldsOfWork: [], authorityCollisions: [],
    })).toMatchObject({ status: "eligible", reasonCode: "official_creator_role" });
  });

  it("records but does not let an auxiliary authority collision override exact creator-QID evidence", () => {
    expect(classifyArtistEligibility({
      sourceRoles: [{ source: "met-open-access", role: "Artist", classification: "creator" }],
      instanceOf: [{ id: "Q5", label: "human" }], occupations: [], fieldsOfWork: [],
      authorityCollisions: [{ authorityId: "metConstituent:1", qids: ["Q1", "Q2"] }],
    })).toMatchObject({ status: "eligible", reasonCode: "official_creator_role_authority_collision" });
  });

  it("rejects a subject-only source identity and isolates collectives", () => {
    expect(classifyArtistEligibility({
      sourceRoles: [{ source: "met-open-access", role: "Sitter", classification: "non_creator" }],
      instanceOf: [{ id: "Q5", label: "human" }], occupations: [], fieldsOfWork: [], authorityCollisions: [],
    })).toMatchObject({ status: "ineligible", reasonCode: "non_creator_role_only" });
    expect(classifyArtistEligibility({
      sourceRoles: [{ source: "met-open-access", role: "Artist", classification: "creator" }],
      instanceOf: [{ id: "Q2088357", label: "artist collective" }], occupations: [], fieldsOfWork: [], authorityCollisions: [],
    })).toMatchObject({ status: "review", reasonCode: "collective_policy_unresolved" });
  });
});
