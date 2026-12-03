import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildVenueBasicAcquisitionManifest,
  venueBasicAcquisitionChecksum,
} from "./build-venue-basic-acquisition.mjs";

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

describe("Order 344.25 Venue basic acquisition manifest", () => {
  const proposal = readJson("data/venue-coverage/venue-acquisition-manifest.v1.json");
  const input = readJson("data/venue-coverage/venue-acquisition-execution-input.v2.json");
  const v10 = readJson("artifacts/order3442/venue-eligibility-manifest.v10.json");
  const reconciliation = readJson("artifacts/order34425/production-reconciliation.v1.json");

  it("classifies the exact approved 37 candidates once", () => {
    const { manifest, summary } = buildVenueBasicAcquisitionManifest(input, proposal, v10, reconciliation);

    expect(manifest.records).toHaveLength(37);
    expect(new Set(manifest.records.map((record) => record.candidateId)).size).toBe(37);
    expect(summary.counts).toEqual({
      new_draft_acquisition: 28,
      existing_review_to_keep: 2,
      existing_keep_reuse: 4,
      deferred_ambiguous: 1,
      no_acquisition: 2,
    });
    expect(summary.expectedProduction).toEqual({
      physicalVenues: 4_974,
      keep: 599,
      review: 3_776,
      exclude: 599,
    });
  });

  it("produces a deterministic checksum independent of input ordering", () => {
    const first = buildVenueBasicAcquisitionManifest(input, proposal, v10, reconciliation).manifest;
    const reversed = {
      ...input,
      newDraft: [...input.newDraft].reverse(),
      reviewToKeep: [...input.reviewToKeep].reverse(),
      existingKeepReuse: [...input.existingKeepReuse].reverse(),
    };
    const second = buildVenueBasicAcquisitionManifest(reversed, proposal, v10, reconciliation).manifest;

    expect(second.manifestChecksum).toBe(first.manifestChecksum);
    expect(first.manifestChecksum).toBe(venueBasicAcquisitionChecksum(first.version, first.proposalChecksum, first.records));
  });

  it("rejects scope expansion and Production identity drift", () => {
    expect(() => buildVenueBasicAcquisitionManifest({
      ...input,
      noAcquisition: [...input.noAcquisition, { candidateId: "outside-scope", reason: "invalid" }],
    }, proposal, v10, reconciliation)).toThrow(/outside the approved 37/);

    const drifted = structuredClone(reconciliation);
    const newRecord = drifted.records.find((record) => record.candidateId === input.newDraft[0].candidateId);
    newRecord.productionVenueId = "00000000-0000-4000-8000-000000000001";
    newRecord.productionDecision = "keep";
    expect(() => buildVenueBasicAcquisitionManifest(input, proposal, v10, drifted)).toThrow(/no longer absent/);
  });

  it("requires complete protected relation snapshots for existing Venues", () => {
    const damaged = structuredClone(v10);
    const existing = damaged.records.find((record) => record.venueId === input.reviewToKeep[0].venueId);
    delete existing.relationCounts.all[Object.keys(existing.relationCounts.all)[0]];
    expect(() => buildVenueBasicAcquisitionManifest(input, proposal, damaged, reconciliation)).toThrow(/Incomplete protected relation inventory/);
  });
});
