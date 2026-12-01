import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { evaluateVenueAcquisitionEligibility, filterEligibleVenueIds, getVenueEligibilityGate } from "./venue-eligibility-ledger";

function dbWithRpc(handler: (name: string, args: Record<string, unknown>) => { data?: unknown; error?: unknown }) {
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => ({ data: null, error: null, ...handler(name, args) }));
  return { db: { rpc } as unknown as SupabaseClient, rpc };
}

describe("Venue eligibility ledger boundary", () => {
  it("keeps the legacy surface visible before activation", async () => {
    const { db, rpc } = dbWithRpc(() => ({ data: { active: false, decision: null, reasonCode: "activation_pending" } }));
    await expect(evaluateVenueAcquisitionEligibility(db, {
      sourceKey: "wikidata", externalId: "Q1", qids: ["Q1"], directTypeIds: [], discoveryRootIds: ["Q33506"], relationCounts: {}, relationCountsComplete: true,
    })).resolves.toMatchObject({ allowed: true, gate: { active: false } });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each(["review", "exclude"] as const)("blocks an effective %s decision without rewriting it", async (decision) => {
    const { db, rpc } = dbWithRpc(() => ({ data: { active: true, decision, reasonCode: "manifest_v2" } }));
    await expect(evaluateVenueAcquisitionEligibility(db, {
      sourceKey: "wikidata", externalId: "Q2", qids: ["Q2"], directTypeIds: ["Q207694"], discoveryRootIds: [], relationCounts: {}, relationCountsComplete: true,
    })).resolves.toMatchObject({ allowed: false, gate: { decision } });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("classifies and records an unclassified art candidate before allowing it", async () => {
    const { db, rpc } = dbWithRpc((name) => name === "venue_eligibility_gate"
      ? { data: { active: true, decision: "review", reasonCode: "unclassified" } }
      : { data: {} });
    await expect(evaluateVenueAcquisitionEligibility(db, {
      sourceKey: "wikidata", externalId: "Q3", qids: ["Q3"], directTypeIds: ["Q207694"], discoveryRootIds: ["Q33506"], relationCounts: {}, relationCountsComplete: true,
    })).resolves.toMatchObject({ allowed: true, assessment: { decision: "keep", reasonCode: "art_class" } });
    expect(rpc).toHaveBeenNthCalledWith(2, "record_venue_eligibility_decision", expect.objectContaining({ p_decision: "keep", p_decision_origin: "automatic_gate" }));
  });

  it("records broad museum candidates as review and does not stop later candidates", async () => {
    const { db } = dbWithRpc((name) => name === "venue_eligibility_gate"
      ? { data: { active: true, decision: "review", reasonCode: "unclassified" } }
      : { data: {} });
    await expect(evaluateVenueAcquisitionEligibility(db, {
      sourceKey: "wikidata", externalId: "Q4", qids: ["Q4"], directTypeIds: ["Q33506"], discoveryRootIds: ["Q33506"], relationCounts: {}, relationCountsComplete: true,
    })).resolves.toMatchObject({ allowed: false, assessment: { decision: "review", reasonCode: "broad_discovery_only" } });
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
});
