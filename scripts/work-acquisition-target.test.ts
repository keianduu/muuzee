import { describe, expect, it } from "vitest";
import {
  APPROVED_WORK_PRODUCTION_REF,
  APPROVED_WORK_STG_REF,
  WORK_ACQUISITION_PHASES,
  WORK_CANDIDATE_CAP,
  WORK_SCOPE_COUNT,
  WORK_SCOPE_NAME,
  retryableWorkWorkerError,
  validateWorkAcquisitionTarget,
} from "./lib/work-acquisition-target";

const scope = {
  scope_name: WORK_SCOPE_NAME,
  version: "2026-11-30.1",
  checksum: "a".repeat(64),
  item_count: WORK_SCOPE_COUNT,
  candidate_cap: WORK_CANDIDATE_CAP,
};

describe("Work acquisition target", () => {
  it("hard-binds Production/STG and closed rank windows", () => {
    expect(validateWorkAcquisitionTarget({ target: "prod", projectRef: APPROVED_WORK_PRODUCTION_REF,
      supabaseUrl: `https://${APPROVED_WORK_PRODUCTION_REF}.supabase.co`, phase: "canary", scope, batch: 20 }))
      .toEqual({ phase: "canary", ...WORK_ACQUISITION_PHASES.canary, batch: 20 });
    expect(validateWorkAcquisitionTarget({ target: "stg", projectRef: APPROVED_WORK_STG_REF,
      supabaseUrl: `https://${APPROVED_WORK_STG_REF}.supabase.co`, phase: "full", scope, batch: 50 }))
      .toEqual({ phase: "full", ...WORK_ACQUISITION_PHASES.full, batch: 50 });
  });

  it("rejects wrong targets, changed scope, cap expansion, and open batches", () => {
    const base = { target: "prod" as const, projectRef: APPROVED_WORK_PRODUCTION_REF,
      supabaseUrl: `https://${APPROVED_WORK_PRODUCTION_REF}.supabase.co`, phase: "canary", scope, batch: 20 };
    expect(() => validateWorkAcquisitionTarget({ ...base, projectRef: APPROVED_WORK_STG_REF })).toThrow("approved Production");
    expect(() => validateWorkAcquisitionTarget({ ...base, scope: { ...scope, item_count: 688 } })).toThrow("687/cap-5");
    expect(() => validateWorkAcquisitionTarget({ ...base, scope: { ...scope, candidate_cap: 10 } })).toThrow("687/cap-5");
    expect(() => validateWorkAcquisitionTarget({ ...base, phase: "later" })).toThrow("canary, remainder, or full");
    expect(() => validateWorkAcquisitionTarget({ ...base, batch: 51 })).toThrow("1 to 50");
  });

  it("retries provider transport failures only", () => {
    expect(retryableWorkWorkerError(new Error("APJ 503 timeout"))).toBe(true);
    expect(retryableWorkWorkerError(new Error("Work Source owner integrity mismatch"))).toBe(false);
    expect(retryableWorkWorkerError(new Error("APJ response schema is unknown"))).toBe(false);
  });
});
