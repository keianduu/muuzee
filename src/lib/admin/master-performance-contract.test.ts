import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const repository = readFileSync(new URL("./master-repository.ts", import.meta.url), "utf8");
const core = repository.slice(repository.indexOf("export const MASTER_DETAIL_CORE_SELECTS"), repository.indexOf("export const MASTER_DETAIL_DATA_SELECTS"));
const data = repository.slice(repository.indexOf("export const MASTER_DETAIL_DATA_SELECTS"), repository.indexOf("function asRecords"));
const baseMigration = readFileSync(new URL("../../../supabase/migrations/202612010001_admin_master_list_performance.sql", import.meta.url), "utf8");
const stableMigration = readFileSync(new URL("../../../supabase/migrations/202612010002_admin_master_stable_list_order.sql", import.meta.url), "utf8");
const eligibilityMigration = readFileSync(new URL("../../../supabase/migrations/202612010003_venue_eligibility_ledger.sql", import.meta.url), "utf8");
const rowHelper = stableMigration.slice(stableMigration.indexOf("create or replace function public.admin_master_list_rows"), stableMigration.indexOf("create or replace function public.admin_list_master_ids"));

describe("Admin master performance boundaries", () => {
  it("keeps heavy diagnostics out of the initial detail contract", () => {
    expect(core).not.toContain("venue_coordinate_candidates(*)");
    expect(core).not.toContain("venue_external_match_candidates(*)");
    expect(core).not.toContain("artist_external_match_candidates(*)");
    expect(core).not.toContain("source_image_candidates(*)");
    expect(data).toContain("venue_coordinate_candidates(*)");
    expect(data).toContain("source_image_candidates(*)");
  });

  it("returns a minimal list payload from one RPC", () => {
    expect(repository).toContain('db.rpc("admin_list_master_ids"');
    expect(repository).not.toContain("MASTER_LIST_SELECTS");
    expect(repository).toContain("Array.isArray(pageResult.rows)");
    expect(repository).toContain("MASTER_LIST_COMPATIBILITY_SELECTS[entity]");
    expect(repository).toContain('.in("id", pageIds)');
    expect(stableMigration).toContain("'rows', public.admin_master_list_rows(p_entity, v_ids)");
    expect(rowHelper).not.toContain("raw_payload");
    expect(rowHelper).not.toContain("source_image_candidates");
    expect(rowHelper).not.toContain("venue_external_match_candidates");
  });

  it("keeps the reviewed application safe before and after the stable-list migration", () => {
    expect(repository).toContain("Array.isArray(pageResult.rows)");
    expect(repository).toContain("Array.isArray(pageResult.ids)");
    expect(repository).toContain('code === "PGRST202"');
    expect(repository).toContain("const order = new Map(pageIds.map");
    expect(repository).toContain("normalizeCompatibilityListRows(entity");
    expect(repository).toContain("exhibition_occurrences.length");
    expect(repository).toContain("collection_holdings.length");
    expect(repository).toContain("exhibition_artists.length");
    expect(repository).toContain("work_artists.length");
    expect(stableMigration).toContain("'ids', to_jsonb(v_ids)");
    expect(stableMigration).toContain("'rows', public.admin_master_list_rows(p_entity, v_ids)");
  });

  it("uses a dedicated lightweight list-row endpoint after preserved-order mutations", () => {
    const component = readFileSync(new URL("../../components/admin/master-list.tsx", import.meta.url), "utf8");
    expect(component).toContain("/${detail.id}/list-row");
    expect(component).toContain("replaceRowInPlace(current, body)");
    expect(component).not.toContain("/${detail.id}`, { cache: \"no-store\" }");
  });

  it("reconciles loaded pages when an updated row leaves the active filter", () => {
    const component = readFileSync(new URL("../../components/admin/master-list.tsx", import.meta.url), "utf8");
    expect(component).toContain("latestRows.current.some((row) => row.id === body.id)");
    expect(component).toContain("await reconcileLoadedPages(page, requestVersion)");
    expect(component).not.toContain("current.filter((row) => row.id !== body.id)");
    expect(component).not.toContain("Math.max(0, current - 1)");
  });

  it("drops duplicate and stale mutation responses without reloading unrelated lists", () => {
    const component = readFileSync(new URL("../../components/admin/master-list.tsx", import.meta.url), "utf8");
    expect(component).toContain("detail?.entity && detail.entity !== entity");
    expect(component).toContain("requestVersion !== mutationRequestVersion.current");
    expect(component).toContain("mutationRequestVersion.current += 1");
    expect(component).toContain("requestVersion === mutationRequestVersion.current");
  });

  it("keeps immediate media state and skips unrelated core/Data refetches", () => {
    for (const file of ["../../components/admin/master-editor.tsx", "../../components/admin/venue-editor.tsx"]) {
      const component = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(component).toContain("dispatchAdminMediaMutation");
      expect(component).toContain("invalidateData: false");
      expect(component).toContain("invalidateCore: false");
    }
  });

  it("uses immutable created-at ordering and matching composite indexes", () => {
    expect(stableMigration.match(/order by created_at desc, id desc/g)).toHaveLength(3);
    expect(stableMigration).not.toContain("order by tier_rank");
    expect(stableMigration).not.toContain("order by completeness_percent");
    expect(stableMigration).toContain("venues_admin_created_order_idx");
    expect(stableMigration).toContain("artists_admin_created_order_idx");
    expect(stableMigration).toContain("works_admin_created_order_idx");
  });

  it("calculates completeness only when the explicit compatibility filter is active", () => {
    expect(stableMigration.match(/nullif\(p_options ->> 'completeness', ''\) is null/g)).toHaveLength(3);
    expect(stableMigration.match(/< \(p_options ->> 'completeness'\)::integer/g)).toHaveLength(3);
  });

  it("keeps search and page access service-role only and index-backed", () => {
    expect(baseMigration).toContain("pg_trgm");
    expect(baseMigration).toContain("venues_admin_search_trgm_idx");
    expect(baseMigration).toContain("artists_admin_search_trgm_idx");
    expect(baseMigration).toContain("works_admin_search_trgm_idx");
    expect(stableMigration).toContain("revoke all on function public.admin_master_list_rows");
    expect(stableMigration).toContain("grant execute on function public.admin_master_list_rows");
    expect(stableMigration).toContain("revoke all on function public.admin_list_master_ids");
    expect(stableMigration).toContain("grant execute on function public.admin_list_master_ids");
  });

  it("keeps Venue eligibility filtering inside one stable service-role RPC", () => {
    expect(repository).toContain('db.rpc("admin_list_venue_ids"');
    expect(eligibilityMigration).toContain("create or replace function public.admin_list_venue_ids");
    expect(eligibilityMigration).toContain("order by created_at desc, id desc");
    expect(eligibilityMigration).toContain("eligibility.decision = v_eligibility");
    expect(eligibilityMigration).toContain("grant execute on function public.admin_list_venue_ids(jsonb, integer, integer) to service_role");
  });

  it("keeps ledger activation complete, relation-guarded, and reversible", () => {
    expect(eligibilityMigration).toContain("venue_eligibility_isolation_active");
    expect(eligibilityMigration).toContain("apply_venue_eligibility_manifest_v2");
    expect(eligibilityMigration).toContain("deactivate_venue_eligibility_policy");
    expect(eligibilityMigration).toContain("p_relation_snapshot is distinct from public.venue_eligibility_foreign_key_snapshot()");
    expect(eligibilityMigration).toContain("extensions.digest(convert_to(p_manifest_content, 'UTF8'), 'sha256')");
    expect(eligibilityMigration).toContain("with manifest_rows as materialized");
    expect(eligibilityMigration).toContain("get diagnostics v_inserted = row_count");
    expect(eligibilityMigration).not.toContain("for v_record in select value from jsonb_array_elements(p_records)");
    expect(eligibilityMigration).toContain("create trigger enforce_venue_eligibility_mutation_trigger");
    expect(eligibilityMigration).toContain("create or replace function public.create_venue_with_eligibility");
    expect(repository).toContain("isVenueEligibilitySchemaMissing(pageError)");
    expect(repository).toContain("MASTER_DETAIL_COMPATIBILITY_SELECTS");
    expect(repository).toContain("isVenueEligibilitySchemaMissing(error)");
  });

  it("keeps special search characters literal instead of treating them as SQL wildcards", () => {
    expect(stableMigration).toContain("v_q_pattern text");
    expect(stableMigration).toContain("replace(replace(replace(lower(v_q)");
    expect(stableMigration.split("like v_q_pattern escape '\\'")).toHaveLength(5);
    expect(stableMigration).not.toContain("like '%' || lower(v_q) || '%'");
  });
});
