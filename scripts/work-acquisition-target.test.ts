import { describe, expect, it } from "vitest";
import {
  APPROVED_WORK_PRODUCTION_REF,
  APPROVED_WORK_STG_REF,
  WORK_ACQUISITION_PHASES,
  WORK_CANDIDATE_CAP,
  WORK_SCOPE_COUNT,
  WORK_SCOPE_NAME,
  decideWorkAcquisitionIdle,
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
      supabaseUrl: `https://${APPROVED_WORK_STG_REF}.supabase.co`, phase: "scale", scope, batch: 50 }))
      .toEqual({ phase: "scale", ...WORK_ACQUISITION_PHASES.scale, batch: 50 });
    expect(validateWorkAcquisitionTarget({ target: "prod", projectRef: APPROVED_WORK_PRODUCTION_REF,
      supabaseUrl: `https://${APPROVED_WORK_PRODUCTION_REF}.supabase.co`, phase: "final", scope, batch: 50 }))
      .toEqual({ phase: "final", ...WORK_ACQUISITION_PHASES.final, batch: 50 });
  });

  it("rejects wrong targets, changed scope, cap expansion, and open batches", () => {
    const base = { target: "prod" as const, projectRef: APPROVED_WORK_PRODUCTION_REF,
      supabaseUrl: `https://${APPROVED_WORK_PRODUCTION_REF}.supabase.co`, phase: "canary", scope, batch: 20 };
    expect(() => validateWorkAcquisitionTarget({ ...base, projectRef: APPROVED_WORK_STG_REF })).toThrow("approved Production");
    expect(() => validateWorkAcquisitionTarget({ ...base, scope: { ...scope, item_count: 688 } })).toThrow("687/cap-5");
    expect(() => validateWorkAcquisitionTarget({ ...base, scope: { ...scope, candidate_cap: 10 } })).toThrow("687/cap-5");
    expect(() => validateWorkAcquisitionTarget({ ...base, phase: "later" })).toThrow("canary, scale, or final");
    expect(() => validateWorkAcquisitionTarget({ ...base, phase: "full" })).toThrow("canary, scale, or final");
    expect(() => validateWorkAcquisitionTarget({ ...base, batch: 51 })).toThrow("1 to 50");
  });

  it("retries provider transport failures only", () => {
    expect(retryableWorkWorkerError(new Error("APJ 503 timeout"))).toBe(true);
    expect(retryableWorkWorkerError(new Error("Work Source owner integrity mismatch"))).toBe(false);
    expect(retryableWorkWorkerError(new Error("APJ response schema is unknown"))).toBe(false);
  });

  it("waits for a scheduled retry without treating claim zero as completion", () => {
    expect(decideWorkAcquisitionIdle({
      terminal: 49,
      expected: 50,
      pending: 1,
      processing: 0,
      nextAttemptAt: "2026-11-30T12:00:30.000Z",
      nowMs: Date.parse("2026-11-30T12:00:00.000Z"),
      deadlineMs: Date.parse("2026-11-30T12:02:00.000Z"),
    })).toEqual({ action: "wait", waitMs: 30_250 });
  });

  it("fails closed for active leases, eligible-but-unclaimed rows, and exhausted runtime", () => {
    const base = {
      terminal: 49,
      expected: 50,
      pending: 1,
      processing: 0,
      nextAttemptAt: "2026-11-30T12:00:30.000Z",
      nowMs: Date.parse("2026-11-30T12:00:00.000Z"),
      deadlineMs: Date.parse("2026-11-30T12:02:00.000Z"),
    };
    expect(decideWorkAcquisitionIdle({ ...base, pending: 0, processing: 1 })).toEqual({
      action: "fail", reason: "active_processing",
    });
    expect(decideWorkAcquisitionIdle({ ...base, nextAttemptAt: "2026-11-30T12:00:00.000Z" })).toEqual({
      action: "fail", reason: "eligible_not_claimed",
    });
    expect(decideWorkAcquisitionIdle({ ...base, deadlineMs: Date.parse("2026-11-30T12:00:20.000Z") })).toEqual({
      action: "fail", reason: "runtime_budget",
    });
    expect(decideWorkAcquisitionIdle({ ...base, terminal: 50, pending: 0, nextAttemptAt: null })).toEqual({
      action: "complete",
    });
  });
});
