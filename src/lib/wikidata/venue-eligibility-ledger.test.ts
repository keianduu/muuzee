import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createVenueWithEligibility, evaluateVenueAcquisitionEligibility, filterEligibleVenueIds, getVenueEligibilityGate, isVenueEligibilitySchemaMissing } from "./venue-eligibility-ledger";

function dbWithRpc(handler: (name: string, args: Record<string, unknown>) => { data?: unknown; error?: unknown }) {
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => ({ data: null, error: null, ...handler(name, args) }));
  return { db: { rpc } as unknown as SupabaseClient, rpc };
}

describe("Venue eligibility ledger boundary", () => {
  it("keeps the legacy surface visible before activation", async () => {
    const { db, rpc } = dbWithRpc(() => ({ data: { active: false, decision: null, reasonCode: "activation_pending" } }));
    await expect(evaluateVenueAcquisitionEligibility(db, {
      sourceKey: "wikidata", externalId: "Q1", qids: ["Q1"], directTypeIds: [], discoveryRootIds: ["Q33506"], countryCode: "JP", relationCounts: {}, relationCountsComplete: true,
    })).resolves.toMatchObject({ allowed: true, gate: { active: false } });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each(["review", "exclude"] as const)("blocks an effective %s decision without rewriting it", async (decision) => {
    const { db, rpc } = dbWithRpc(() => ({ data: { active: true, decision, reasonCode: "manifest_v2" } }));
    await expect(evaluateVenueAcquisitionEligibility(db, {
      sourceKey: "wikidata", externalId: "Q2", qids: ["Q2"], directTypeIds: ["Q207694"], discoveryRootIds: [], countryCode: "JP", relationCounts: {}, relationCountsComplete: true,
    })).resolves.toMatchObject({ allowed: false, gate: { decision } });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("classifies and records an unclassified art candidate before allowing it", async () => {
    const { db, rpc } = dbWithRpc((name) => name === "venue_eligibility_gate"
      ? { data: { active: true, decision: "review", reasonCode: "unclassified" } }
      : { data: {} });
    await expect(evaluateVenueAcquisitionEligibility(db, {
      sourceKey: "wikidata", externalId: "Q3", qids: ["Q3"], directTypeIds: ["Q207694"], discoveryRootIds: ["Q33506"], countryCode: "JP", relationCounts: {}, relationCountsComplete: true,
    })).resolves.toMatchObject({ allowed: true, assessment: { decision: "keep", reasonCode: "core_art_class" } });
    expect(rpc).toHaveBeenNthCalledWith(2, "record_venue_eligibility_decision", expect.objectContaining({ p_decision: "keep", p_decision_origin: "automatic_gate" }));
  });

  it("records broad museum candidates as review and does not stop later candidates", async () => {
    const { db } = dbWithRpc((name) => name === "venue_eligibility_gate"
      ? { data: { active: true, decision: "review", reasonCode: "unclassified" } }
      : { data: {} });
    await expect(evaluateVenueAcquisitionEligibility(db, {
      sourceKey: "wikidata", externalId: "Q4", qids: ["Q4"], directTypeIds: ["Q33506"], discoveryRootIds: ["Q33506"], countryCode: "JP", relationCounts: {}, relationCountsComplete: true,
    })).resolves.toMatchObject({ allowed: false, assessment: { decision: "review", reasonCode: "boundary_category_requires_evidence" } });
  });

  it.each(["Q3329412", "Q133269026"])("keeps boundary class %s out of automatic Keep", async (classId) => {
    const { db } = dbWithRpc((name) => name === "venue_eligibility_gate"
      ? { data: { active: true, decision: "review", reasonCode: "unclassified" } }
      : { data: {} });
    await expect(evaluateVenueAcquisitionEligibility(db, {
      sourceKey: "wikidata", externalId: "Q-boundary", qids: ["Q999"], directTypeIds: [classId],
      discoveryRootIds: ["Q33506"], countryCode: "JP", relationCounts: {}, relationCountsComplete: true,
    })).resolves.toMatchObject({ allowed: false, assessment: { decision: "review", reasonCode: "boundary_category_requires_evidence" } });
  });

  it("uses the DB eligibility filter for resolver candidates", async () => {
    const { db, rpc } = dbWithRpc(() => ({ data: ["keep-id"] }));
    await expect(filterEligibleVenueIds(db, ["review-id", "keep-id", "keep-id"])).resolves.toEqual(["keep-id"]);
    expect(rpc).toHaveBeenCalledWith("filter_venue_resolution_ids", { p_ids: ["review-id", "keep-id"] });
  });

  it("fails closed when the eligibility RPC fails", async () => {
    const { db } = dbWithRpc(() => ({ error: new Error("eligibility unavailable") }));
    await expect(getVenueEligibilityGate(db, { sourceKey: "wikidata", externalId: "Q5" })).rejects.toThrow("eligibility unavailable");
  });

  it("uses the pre-migration compatibility surface only for a missing eligibility schema", async () => {
    const missing = { code: "PGRST202", message: "Could not find the function public.venue_eligibility_gate" };
    const { db } = dbWithRpc(() => ({ error: missing }));
    await expect(getVenueEligibilityGate(db, { sourceKey: "wikidata", externalId: "Q6" }))
      .resolves.toEqual({ active: false, decision: null, reasonCode: "schema_pending" });
    await expect(filterEligibleVenueIds(db, ["one", "one", "two"])).resolves.toEqual(["one", "two"]);
    expect(isVenueEligibilitySchemaMissing({ code: "PGRST200", message: "Could not find a relationship between 'venues' and 'venue_eligibility_decisions' in the schema cache" })).toBe(true);
  });

  it("uses atomic classified Venue creation when the migration is present", async () => {
    const rpc = vi.fn(async () => ({ data: { id: "venue-id", name: "Museum" }, error: null }));
    const from = vi.fn();
    const db = { rpc, from } as unknown as SupabaseClient;
    await expect(createVenueWithEligibility(db, { name: "Museum", slug: "museum" }, {
      sourceKey: "manual", externalId: "museum", reasonCode: "explicit_manual_creation",
      evidence: {}, decisionOrigin: "manual_admin_creation", eventKey: "manual:museum",
    })).resolves.toMatchObject({ id: "venue-id" });
    expect(rpc).toHaveBeenCalledWith("create_venue_with_eligibility", expect.objectContaining({ p_decision_origin: "manual_admin_creation" }));
    expect(from).not.toHaveBeenCalled();
  });

  it("falls back to legacy insert only when the atomic creation RPC is absent", async () => {
    const missing = { code: "PGRST202", message: "Could not find the function public.create_venue_with_eligibility" };
    const rpc = vi.fn(async () => ({ data: null, error: missing }));
    const single = vi.fn(async () => ({ data: { id: "legacy-id", name: "Legacy" }, error: null }));
    const select = vi.fn(() => ({ single }));
    const insert = vi.fn(() => ({ select }));
    const from = vi.fn(() => ({ insert }));
    const db = { rpc, from } as unknown as SupabaseClient;
    await expect(createVenueWithEligibility(db, { name: "Legacy", slug: "legacy" }, {
      sourceKey: "manual", externalId: "legacy", reasonCode: "explicit_manual_creation",
      evidence: {}, decisionOrigin: "manual_admin_creation", eventKey: "manual:legacy",
    })).resolves.toMatchObject({ id: "legacy-id" });
    expect(from).toHaveBeenCalledWith("venues");
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
