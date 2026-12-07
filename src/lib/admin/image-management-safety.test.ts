import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(new URL("../../../supabase/migrations/202612070001_image_management_safety.sql", import.meta.url), "utf8");
const rolloutMigration = readFileSync(new URL("../../../supabase/migrations/202612070002_image_management_rollout_safety.sql", import.meta.url), "utf8");
const masterRepository = readFileSync(new URL("./master-repository.ts", import.meta.url), "utf8");
const publicExhibition = readFileSync(new URL("../public/exhibition-detail.ts", import.meta.url), "utf8");
const bulkRightsRoute = readFileSync(new URL("../../app/api/admin/masters/[entity]/image-candidates/bulk-rights/route.ts", import.meta.url), "utf8");
const candidateRightsRoute = readFileSync(new URL("../../app/api/admin/masters/[entity]/[id]/image-candidates/[candidateId]/route.ts", import.meta.url), "utf8");
const mediaRoute = readFileSync(new URL("../../app/api/admin/masters/[entity]/[id]/media/[mediaId]/route.ts", import.meta.url), "utf8");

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

  it("requires exact class-A Evidence snapshots and propagates Candidate revocation to Media", () => {
    expect(rolloutMigration).toContain("p_policy_version <> '2026-12-07.1'");
    expect(rolloutMigration).toContain("Bulk approval is limited to class A");
    expect(rolloutMigration).toContain("evidenceFingerprints");
    expect(rolloutMigration).toContain("candidate_rights_revoked");
    expect(rolloutMigration).toContain("update public.media_assets");
  });

  it("authenticates the Human admin before using the service-role read path", () => {
    expect(bulkRightsRoute.indexOf("await currentAdminActorId()"))
      .toBeLessThan(bulkRightsRoute.indexOf("createSupabaseAdminClient()"));
    expect(bulkRightsRoute).not.toContain("body.evidenceUrl");
    expect(bulkRightsRoute).not.toContain("body.reason");
    expect(candidateRightsRoute).not.toContain("body.reason");
    expect(candidateRightsRoute).not.toContain("body.evidenceUrl");
    expect(mediaRoute).not.toContain("body.reason");
    expect(mediaRoute).not.toContain("error instanceof Error ? error.message");
  });

  it("exposes bounded server-side exception filters instead of loading every Master", () => {
    expect(migration).toContain("admin_list_image_exception_ids");
    expect(migration).toContain("limit v_page_size offset v_offset");
    expect(migration).toContain("rights_expired_changed");
    expect(migration).toContain("identity_mismatch");
    expect(masterRepository).toContain("listImageExceptionPage");
    expect(masterRepository).toContain("first.total > 10_000");
    expect(masterRepository).toContain("safeProviderErrorCode(error)");
    expect(masterRepository).toContain('operation: options.imageIssue ? "image_exception_rpc" : "master_list_rpc"');
    expect(masterRepository).not.toContain("console.error(error)");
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
    expect(publicExhibition).toContain("SIGNED_URL_TTL_SECONDS = 60");
  });
});
