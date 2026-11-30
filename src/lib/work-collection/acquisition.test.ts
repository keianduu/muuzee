import { describe, expect, it } from "vitest";
import { safeWorkAcquisitionError } from "./acquisition";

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
});
