export const APPROVED_WORK_PRODUCTION_REF = "lqinmolonctddovltujy";
export const APPROVED_WORK_STG_REF = "steibqgeoqcsfsafaqcv";
export const WORK_SCOPE_NAME = "production-apj-work-foundation";
export const WORK_SCOPE_COUNT = 687;
export const WORK_CANDIDATE_CAP = 5;

export const WORK_ACQUISITION_PHASES = {
  canary: { rankMin: 1, rankMax: 50 },
  remainder: { rankMin: 51, rankMax: WORK_SCOPE_COUNT },
  full: { rankMin: 1, rankMax: WORK_SCOPE_COUNT },
} as const;

export type WorkAcquisitionPhase = keyof typeof WORK_ACQUISITION_PHASES;

export function validateWorkAcquisitionTarget(input: {
  target: "local" | "stg" | "prod";
  projectRef?: string;
  supabaseUrl: string;
  phase: string;
  scope: { scope_name: string; version: string; checksum: string; item_count: number; candidate_cap: number };
  batch: number;
}) {
  const api = new URL(input.supabaseUrl);
  if (input.target === "prod") {
    if (input.projectRef !== APPROVED_WORK_PRODUCTION_REF
      || api.protocol !== "https:"
      || api.hostname !== `${APPROVED_WORK_PRODUCTION_REF}.supabase.co`) {
      throw new Error("Work acquisition target is not the approved Production project");
    }
  } else if (input.target === "stg") {
    if (input.projectRef !== APPROVED_WORK_STG_REF
      || api.protocol !== "https:"
      || api.hostname !== `${APPROVED_WORK_STG_REF}.supabase.co`) {
      throw new Error("Work acquisition target is not the approved STG project");
    }
  } else if (api.protocol !== "http:" || !/^(127\.0\.0\.1|localhost)$/.test(api.hostname)) {
    throw new Error("LOCAL Work acquisition requires a LOCAL Supabase URL");
  }
  if (input.scope.scope_name !== WORK_SCOPE_NAME
    || !input.scope.version.trim()
    || !/^[0-9a-f]{64}$/.test(input.scope.checksum)
    || input.scope.item_count !== WORK_SCOPE_COUNT
    || input.scope.candidate_cap !== WORK_CANDIDATE_CAP) {
    throw new Error("Work acquisition requires the exact immutable APJ 687/cap-5 scope");
  }
  const phase = input.phase.toLowerCase() as WorkAcquisitionPhase;
  const ranks = WORK_ACQUISITION_PHASES[phase];
  if (!ranks) throw new Error("Work acquisition phase must be canary, remainder, or full");
  const batch = Math.floor(input.batch);
  if (!Number.isInteger(batch) || batch < 1 || batch > 50) {
    throw new Error("Work acquisition batch must contain 1 to 50 Artists");
  }
  return { phase, ...ranks, batch };
}

export function retryableWorkWorkerError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /\b(?:429|502|503|504)\b|rate.?limit|timed? ?out|timeout|fetch failed|network|ECONN(?:RESET|REFUSED|ABORTED)|EAI_AGAIN|ENET(?:UNREACH|DOWN)|socket hang up/i.test(message)
    && !/identity|owner|contract|scope|rank|boundary|outside|security|permission|forbidden|unauthorized|RLS|row.level|duplicate|publication|provenance|integrity|schema is unknown/i.test(message);
}

export type WorkAcquisitionIdleDecision =
  | { action: "complete" }
  | { action: "wait"; waitMs: number }
  | { action: "fail"; reason: "active_processing" | "eligible_not_claimed" | "runtime_budget" | "incomplete" };

export function decideWorkAcquisitionIdle(input: {
  terminal: number;
  expected: number;
  pending: number;
  processing: number;
  nextAttemptAt: string | null;
  nowMs: number;
  deadlineMs: number;
}): WorkAcquisitionIdleDecision {
  if (input.terminal === input.expected) return { action: "complete" };
  if (input.processing > 0) return { action: "fail", reason: "active_processing" };
  if (input.pending <= 0 || !input.nextAttemptAt) return { action: "fail", reason: "incomplete" };

  const nextAttemptMs = Date.parse(input.nextAttemptAt);
  if (!Number.isFinite(nextAttemptMs) || nextAttemptMs <= input.nowMs) {
    return { action: "fail", reason: "eligible_not_claimed" };
  }
  const waitMs = nextAttemptMs - input.nowMs + 250;
  if (input.nowMs + waitMs >= input.deadlineMs) {
    return { action: "fail", reason: "runtime_budget" };
  }
  return { action: "wait", waitMs };
}
