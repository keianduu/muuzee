import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { currentAdminActorId } from "@/lib/admin/admin-actor";
import { assertBulkCandidateRightsApproval, type CandidateRightsApprovalRow } from "@/lib/admin/image-rights-approval";
import { IMAGE_MANAGEMENT_POLICY_VERSION, reviewCandidateRights } from "@/lib/admin/image-management-transition";
import { isImageOwnerEntity } from "@/lib/admin/master-primary-image";
import { safeImageManagementRouteError } from "@/lib/security/safe-operational-error";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request, { params }: { params: Promise<{ entity: string }> }) {
  try {
    const { entity } = await params;
    if (!isImageOwnerEntity(entity)) throw new Error("Invalid image owner entity");
    const body = await request.json() as {
      candidateIds?: string[];
      ownerId?: string;
      policyVersion?: string;
      expectedEvidence?: Array<{ candidateId: string; fingerprint: string }>;
      confirmScope?: boolean;
    };
    const candidateIds = [...new Set(body.candidateIds || [])];
    if (!body.confirmScope) throw new Error("対象集合の明示的な確認が必要です。");
    if (!candidateIds.length || candidateIds.length > 100 || candidateIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error("Candidate scope must contain 1 to 100 explicit IDs");
    if (!body.ownerId || !/^[0-9a-f-]{36}$/i.test(body.ownerId)) throw new Error("Candidate ownershipが一致しません。");
    const actorId = await currentAdminActorId();
    const db = createSupabaseAdminClient();
    const { data, error } = await db
      .from("source_image_candidates")
      .select("*,source_records!inner(exhibition_id,venue_id,artist_id,work_id)")
      .in("id", candidateIds);
    if (error) throw error;
    const candidates = (data || []) as unknown as CandidateRightsApprovalRow[];
    if (candidates.length !== candidateIds.length) throw new Error("Candidate ownershipが一致しません。");
    const evidence = assertBulkCandidateRightsApproval({
      entity,
      ownerId: body.ownerId,
      policyVersion: body.policyVersion || "",
      candidates,
      expectedEvidence: body.expectedEvidence || [],
    });
    const result = await reviewCandidateRights(db, entity, candidateIds, "approved", actorId, evidence, IMAGE_MANAGEMENT_POLICY_VERSION);
    revalidatePath(`/admin/${entity}`);
    revalidatePath(`/admin/${entity}/${body.ownerId}`);
    return NextResponse.json({ message: `${result.reviewed}件のRightsを確認済みにしました。`, ...result });
  } catch (error) {
    return NextResponse.json({ error: safeImageManagementRouteError(error, "Bulk Rights review failed safely") }, { status: 400 });
  }
}
