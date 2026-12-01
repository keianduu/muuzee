import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const repository = readFileSync(new URL("./master-repository.ts", import.meta.url), "utf8");
const list = repository.slice(repository.indexOf("export const MASTER_LIST_SELECTS"), repository.indexOf("function asRecords"));
const core = repository.slice(repository.indexOf("export const MASTER_DETAIL_CORE_SELECTS"), repository.indexOf("export const MASTER_DETAIL_DATA_SELECTS"));
const data = repository.slice(repository.indexOf("export const MASTER_DETAIL_DATA_SELECTS"), repository.indexOf("export const MASTER_LIST_SELECTS"));
const migration = readFileSync(new URL("../../../supabase/migrations/202612010001_admin_master_list_performance.sql", import.meta.url), "utf8");

describe("Admin master performance boundaries", () => {
  it("keeps heavy diagnostics out of the initial detail contract", () => {
    expect(core).not.toContain("venue_coordinate_candidates(*)");
    expect(core).not.toContain("venue_external_match_candidates(*)");
    expect(core).not.toContain("artist_external_match_candidates(*)");
    expect(core).not.toContain("source_image_candidates(*)");
    expect(data).toContain("venue_coordinate_candidates(*)");
    expect(data).toContain("source_image_candidates(*)");
  });

  it("keeps raw payloads and full candidate rows out of list contracts", () => {
    expect(list).not.toContain("raw_payload");
    expect(list).not.toContain("source_image_candidates(*)");
    expect(list).not.toContain("media_assets(*)");
  });

  it("uses a dedicated lightweight list-row endpoint after preserved-order mutations", () => {
    const component = readFileSync(new URL("../../components/admin/master-list.tsx", import.meta.url), "utf8");
    expect(component).toContain("/${detail.id}/list-row");
    expect(component).not.toContain("/${detail.id}`, { cache: \"no-store\" }");
  });

  it("keeps immediate media state and skips unrelated Data invalidation", () => {
    for (const file of ["../../components/admin/master-editor.tsx", "../../components/admin/venue-editor.tsx"]) {
      const component = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(component).toContain("dispatchAdminMediaMutation");
      expect(component).toContain("invalidateData: false");
    }
  });

  it("pages every Master entity in the database without application-wide ID scans", () => {
    expect(repository).toContain('db.rpc("admin_list_master_ids"');
    expect(repository).not.toContain("async function findSearchIds");
    expect(repository).not.toContain("async function filteredIdsByRelation");
    expect(repository).not.toContain("async function allVenueListOrderRows");
    expect(repository).not.toContain("async function allArtistListOrderRows");
    expect(migration).toContain("limit v_page_size offset v_offset");
    expect(migration.match(/limit v_page_size offset v_offset/g)).toHaveLength(3);
    expect(migration.match(/select count\(\*\)::integer as filtered_total from filtered/g)).toHaveLength(3);
    expect(migration.match(/'total', \(select filtered_total from counts\)/g)).toHaveLength(3);
  });

  it("keeps search and page access service-role only and index-backed", () => {
    expect(migration).toContain("pg_trgm");
    expect(migration).toContain("venues_admin_search_trgm_idx");
    expect(migration).toContain("artists_admin_search_trgm_idx");
    expect(migration).toContain("works_admin_search_trgm_idx");
    expect(migration).toContain("revoke all on function public.admin_list_master_ids");
    expect(migration).toContain("grant execute on function public.admin_list_master_ids");
  });

  it("keeps special search characters literal instead of treating them as SQL wildcards", () => {
    expect(migration).toContain("v_q_pattern text");
    expect(migration).toContain("replace(replace(replace(lower(v_q)");
    expect(migration.split("like v_q_pattern escape '\\'")).toHaveLength(5);
    expect(migration).not.toContain("like '%' || lower(v_q) || '%'");
  });
});
