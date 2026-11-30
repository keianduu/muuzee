import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../../supabase/migrations/202611300003_work_acquisition_foundation.sql", import.meta.url),
  "utf8",
);

describe("Work acquisition foundation migration", () => {
  it("persists an immutable APJ-only scope with bounded resumable Inventory", () => {
    expect(migration).toContain("create table public.work_acquisition_scopes");
    expect(migration).toContain("create table public.work_acquisition_inventory");
    expect(migration).toContain("p_scope_name <> 'production-apj-work-foundation'");
    expect(migration).toContain("p_candidate_cap <> 5");
    expect(migration).toContain("key = 'apj_shuzo'");
    expect(migration).toContain("for update skip locked");
    expect(migration).toContain("work_initial_acquisition_single_running_uq");
  });

  it("keeps Candidate, Source ownership, adoption, and Inventory settlement atomic", () => {
    const settlement = migration.slice(
      migration.indexOf("create or replace function public.settle_apj_work_acquisition_artist"),
      migration.indexOf("create or replace function public.retry_work_acquisition_inventory"),
    );
    expect(settlement).toContain("Work acquisition settlement does not own the Inventory lease");
    expect(settlement).toContain("Provider failure cannot be settled as a successful Work acquisition");
    expect(settlement).toContain("Imported Candidate and Source owner mismatch during settlement");
    expect(settlement).toContain("creatorVerified");
    expect(settlement).toContain("select public.auto_apply_work_candidate");
    expect(settlement).toContain("state = v_result_state");
    expect(settlement).not.toContain("work_presentations");
  });

  it("isolates cross-source identity and preserves Human relation decisions", () => {
    expect(migration).toContain("cross_source_identity_requires_review");
    expect(migration).toContain("old.source = 'manual' and new.source is distinct from 'manual'");
    expect(migration).toContain("if old.visibility_overridden then");
    expect(migration).toContain("Exact Source ownership is the sole automatic reuse boundary");
  });

  it("has bounded retry and stale-run recovery contracts", () => {
    expect(migration).toContain("v_inventory.attempt_count >= 3");
    expect(migration).toContain("provider_failure_exhausted");
    expect(migration).toContain("Recovered expired Work acquisition lease");
    expect(migration).toContain("Work acquisition run still owns an active lease");
  });
});
