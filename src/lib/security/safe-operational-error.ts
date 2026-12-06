const SAFE_DAILY_SYNC_ERRORS = new Set([
  "Explicit Exhibition scope must be an array",
  "Explicit Exhibition scope contains an invalid external ID",
  "Explicit Exhibition scope exceeds 30 records",
  "Explicit Exhibition scope exceeds sample limit",
  "Explicit Exhibition scope cannot be combined with existing-record backfill",
]);

function rawMessage(error: unknown) {
  return error instanceof Error ? error.message : null;
}

export function safeDailySyncRouteError(error: unknown) {
  const message = rawMessage(error);
  return message && SAFE_DAILY_SYNC_ERRORS.has(message) ? message : "Daily Sync failed safely";
}

export function safeTargetedResolutionError(_error: unknown, fallback = "Targeted resolution failed safely") {
  return fallback;
}

export type VenueImageProviderFailureKind = "retryable_provider_failure" | "permanent_provider_failure";

function errorCode(error: unknown) {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  return typeof error.code === "string" ? error.code : null;
}

function errorStatus(error: unknown) {
  if (!error || typeof error !== "object" || !("status" in error)) return null;
  return typeof error.status === "number" ? error.status : null;
}

export function classifyVenueImageProviderFailure(error: unknown): VenueImageProviderFailureKind {
  const code = errorCode(error);
  const status = errorStatus(error);
  if (["ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT", "EAI_AGAIN"].includes(code || "")) {
    return "retryable_provider_failure";
  }
  if (status !== null && [408, 425, 429].includes(status)) return "retryable_provider_failure";
  if (status !== null && status >= 500) return "retryable_provider_failure";
  if (error instanceof TypeError || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))) {
    return "retryable_provider_failure";
  }
  // Message inspection is classification-only. The message is never returned,
  // persisted, logged, or attached to the safe operational result.
  if (error instanceof Error && /(?:HTTP\s+(?:408|425|429|5\d\d)\b|timed?\s*out|timeout|ECONN|ENET|EAI_AGAIN|socket|fetch failed|temporar(?:y|ily)|rate limit)/i.test(error.message)) {
    return "retryable_provider_failure";
  }
  return "permanent_provider_failure";
}

export function safeVenueImageOperationalError(
  error: unknown,
  context = "Venue image discovery",
) {
  return `${context} failed (${classifyVenueImageProviderFailure(error)}). Provider output was suppressed.`;
}
