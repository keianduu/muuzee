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
