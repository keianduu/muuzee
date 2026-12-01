import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const repository = readFileSync(new URL("./master-repository.ts", import.meta.url), "utf8");
const core = repository.slice(repository.indexOf("export const MASTER_DETAIL_CORE_SELECTS"), repository.indexOf("export const MASTER_DETAIL_DATA_SELECTS"));
const data = repository.slice(repository.indexOf("export const MASTER_DETAIL_DATA_SELECTS"), repository.indexOf("function asRecords"));
const baseMigration = readFileSync(new URL("../../../supabase/migrations/202612010001_admin_master_list_performance.sql", import.meta.url), "utf8");
const stableMigration = readFileSync(new URL("../../../supabase/migrations/202612010002_admin_master_stable_list_order.sql", import.meta.url), "utf8");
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
    expect(repository).not.toContain(".in(\"id\", pageIds)");
    expect(stableMigration).toContain("'rows', public.admin_master_list_rows(p_entity, v_ids)");
    expect(rowHelper).not.toContain("raw_payload");
    expect(rowHelper).not.toContain("source_image_candidates");
    expect(rowHelper).not.toContain("venue_external_match_candidates");
  });

  it("uses a dedicated lightweight list-row endpoint after preserved-order mutations", () => {
    const component = readFileSync(new URL("../../components/admin/master-list.tsx", import.meta.url), "utf8");
    expect(component).toContain("/${detail.id}/list-row");
    expect(component).toContain("replaceRowInPlace(current, body)");
    expect(component).not.toContain("/${detail.id}`, { cache: \"no-store\" }");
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

  it("keeps special search characters literal instead of treating them as SQL wildcards", () => {
    expect(stableMigration).toContain("v_q_pattern text");
    expect(stableMigration).toContain("replace(replace(replace(lower(v_q)");
    expect(stableMigration.split("like v_q_pattern escape '\\'")).toHaveLength(5);
    expect(stableMigration).not.toContain("like '%' || lower(v_q) || '%'");
  });
});
