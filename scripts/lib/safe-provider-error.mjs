const SAFE_ERROR_CODES = new Set([
  "EACCES",
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOENT",
  "ETIMEDOUT",
  "CONTINUATION_BOUNDARY",
  "CONTINUATION_RESUME",
  "ELIGIBILITY_ISOLATION",
  "FIXTURE_INSERT",
  "IDENTITY_ISOLATION",
  "IDEMPOTENCY",
  "MEDIA_GUARD",
  "PROCESS_EXIT",
  "PROVENANCE_GUARD",
  "RELATION_SETTLEMENT",
  "RESOLUTION_COUNT",
  "RESOLUTION_MATRIX",
  "RESOLUTION_RUNNER",
  "RETRY_RESUME",
  "SCOPE_GUARD",
]);

export function safeProviderError(context, error) {
  const code = error && typeof error === "object" && typeof error.code === "string"
    ? error.code
    : null;
  const safeCode = code && SAFE_ERROR_CODES.has(code) ? ` (${code})` : "";
  return `${context} failed${safeCode}. Provider output was suppressed.`;
}

export function parseSupabaseSecretKeyPayload(payload, expectedName) {
  if (!Array.isArray(payload) || typeof expectedName !== "string" || expectedName.length === 0) {
    throw new Error("Supabase key metadata was invalid.");
  }

  const matches = payload.filter((record) => record && typeof record === "object" && record.name === expectedName);
  if (matches.length !== 1) throw new Error("Expected Supabase secret key metadata was not present exactly once.");
  const record = matches[0];
  if (record.type !== "secret") throw new Error("Expected Supabase key was not a secret key.");
  const value = typeof record.api_key === "string"
    ? record.api_key
    : typeof record.value === "string"
      ? record.value
      : null;
  if (!value || !value.startsWith("sb_secret_")) {
    throw new Error("Supabase secret key value was unavailable.");
  }
  return value;
}

export function allowlistedCanaryResult(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Canary result was invalid.");
  }
  const allowed = {
    fixture: payload.fixture,
    target: payload.target,
    resolvedMatrix: payload.resolvedMatrix,
    ambiguity: payload.ambiguity,
    insufficientEvidence: payload.insufficientEvidence,
    partialFailureResume: payload.partialFailureResume,
    continuation51: payload.continuation51,
    manualProvenance: payload.manualProvenance,
    mediaMutation: payload.mediaMutation,
  };
  if (allowed.target !== "STG" || allowed.fixture !== "Order 344.26 Exhibition resolution E2E") {
    throw new Error("Canary result target was invalid.");
  }
  return allowed;
}
