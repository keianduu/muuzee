import { describe, expect, it } from "vitest";
import { safeWorkAcquisitionError, workAcquisitionFailureRelease } from "./acquisition";

describe("Work acquisition error reporting", () => {
  it("preserves safe PostgREST error metadata instead of [object Object]", () => {
    expect(safeWorkAcquisitionError({
      message: "constraint violation",
      code: "23505",
      hint: "review identity ownership",
      details: "not included in the operational error",
    })).toBe("constraint violation | code=23505 | hint=review identity ownership");
  });

  it("does not serialize unknown structured payloads", () => {
    expect(safeWorkAcquisitionError({ secret: "must-not-appear" }))
      .toBe("Unknown structured provider or database error");
  });

  it("releases only the failed run claim into an explicit resumable state", () => {
    expect(workAcquisitionFailureRelease(
      { message: "year range rejected", code: "23514" },
      new Date("2026-11-30T13:52:30.000Z"),
    )).toEqual({
      state: "pending",
      claimed_run_id: null,
      lease_expires_at: null,
      next_attempt_at: "2026-11-30T13:52:30.000Z",
      last_error: "year range rejected | code=23514",
      result_status: "worker_failure_released",
      processed_at: null,
    });
  });
});
