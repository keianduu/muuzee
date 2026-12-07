import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(new URL("../../../supabase/migrations/202612070001_image_management_safety.sql", import.meta.url), "utf8");
const masterRepository = readFileSync(new URL("./master-repository.ts", import.meta.url), "utf8");
const publicExhibition = readFileSync(new URL("../public/exhibition-detail.ts", import.meta.url), "utf8");

describe("image management transaction contract", () => {
  it("locks one owner and changes Primary with an append-only audit event", () => {
    expect(migration).toContain("pg_advisory_xact_lock");
    expect(migration).toContain("admin_set_media_primary");
    expect(migration).toContain("event_type, actor_id, policy_version");
    expect(migration).toContain("'primary_changed'");
  });

  it("registers Candidate Media without rejecting sibling Candidates", () => {
    expect(migration).toContain("set review_status = 'accepted', is_active = true");
    expect(migration).not.toMatch(/update public\.source_image_candidates[\s\S]{0,120}review_status\s*=\s*'rejected'/i);
  });

  it("requires explicit bounded Candidate IDs, approver, and policy version for bulk Rights", () => {
    expect(migration).toContain("v_expected > 100");
    expect(migration).toContain("Human approver is required");
    expect(migration).toContain("Policy version is required");
  });

  it("exposes bounded server-side exception filters instead of loading every Master", () => {
    expect(migration).toContain("admin_list_image_exception_ids");
    expect(migration).toContain("limit v_page_size offset v_offset");
    expect(migration).toContain("rights_expired_changed");
    expect(migration).toContain("identity_mismatch");
  });

  it("keeps Master publication independent from images while preserving Work relations", () => {
    const publication = masterRepository.slice(
      masterRepository.indexOf("export async function setMasterPublication"),
      masterRepository.indexOf("export async function masterDeleteBlockers"),
    );
    expect(publication).not.toContain("media_assets");
    expect(publication).toContain('db.from("work_artists")');
    expect(publication).toContain('db.from("collection_holdings")');
  });

  it("delivers only approved, unexpired Primary media", () => {
    expect(publicExhibition).toContain('item.rights_status !== "approved"');
    expect(publicExhibition).toContain("item.valid_until >= today");
  });
});
