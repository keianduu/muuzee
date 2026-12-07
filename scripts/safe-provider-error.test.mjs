import { describe, expect, it } from "vitest";
import {
  allowlistedCanaryResult,
  parseSupabaseSecretKeyPayload,
  safeProviderError,
} from "./lib/safe-provider-error.mjs";

describe("safe provider error boundary", () => {
  it("never propagates raw exception messages or attached secret values", () => {
    const secret = "sb_secret_synthetic_must_not_escape";
    const error = Object.assign(new Error(`request failed with ${secret}`), {
      request: { headers: { authorization: `Bearer ${secret}` } },
      environment: { SUPABASE_SERVICE_ROLE_KEY: secret },
      response: { body: secret },
    });
    const output = safeProviderError("Synthetic provider operation", error);
    expect(output).toBe("Synthetic provider operation failed. Provider output was suppressed.");
    expect(output).not.toContain(secret);
  });

  it("reports only an allowlisted internal failure code", () => {
    const secret = "sb_secret_synthetic_internal_error";
    const output = safeProviderError("Safe STG credential operation", Object.assign(
      new Error(`unsafe detail ${secret}`),
      { code: "CONTINUATION_BOUNDARY" },
    ));
    expect(output).toBe("Safe STG credential operation failed (CONTINUATION_BOUNDARY). Provider output was suppressed.");
    expect(output).not.toContain(secret);
  });

  it("extracts exactly one named secret without returning surrounding provider data", () => {
    const secret = "sb_secret_synthetic_bridge_value";
    const payload = [
      { id: "public", name: "publishable", type: "publishable", api_key: "sb_publishable_public" },
      { id: "secret", name: "muuzee_stg_rotation", type: "secret", api_key: secret, extra: "must-not-print" },
    ];
    expect(parseSupabaseSecretKeyPayload(payload, "muuzee_stg_rotation")).toBe(secret);
    expect(() => parseSupabaseSecretKeyPayload(payload, "missing")).toThrow("Expected Supabase secret key metadata was not present exactly once.");
  });

  it("selects the secret record when publishable and secret keys share a name", () => {
    const secret = "sb_secret_synthetic_default";
    expect(parseSupabaseSecretKeyPayload([
      { id: "public", name: "default", type: "publishable", api_key: "sb_publishable_public" },
      { id: "secret", name: "default", type: "secret", api_key: secret },
    ], "default")).toBe(secret);
  });

  it("projects canary output through a fixed allowlist", () => {
    const secret = "sb_secret_synthetic_result_value";
    const output = allowlistedCanaryResult({
      fixture: "Order 344.26 Exhibition resolution E2E",
      target: "STG",
      resolvedMatrix: { venueExisting: 2 },
      ambiguity: "isolated",
      insufficientEvidence: "isolated",
      partialFailureResume: "pass",
      continuation51: "50+1 pass",
      manualProvenance: "preserved",
      mediaMutation: 0,
      providerError: secret,
      requestHeaders: { authorization: secret },
    });
    expect(JSON.stringify(output)).not.toContain(secret);
    expect(output).not.toHaveProperty("providerError");
    expect(output).not.toHaveProperty("requestHeaders");
  });
});
