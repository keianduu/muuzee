import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { currentAdminActorId } from "@/lib/admin/admin-actor";
import { validUuid } from "@/lib/admin/http";
import { IMAGE_MANAGEMENT_POLICY_VERSION, reviewCandidateRights } from "@/lib/admin/image-management-transition";
import { isImageOwnerEntity } from "@/lib/admin/master-primary-image";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function PATCH(request: Request, { params }: { params: Promise<{ entity: string; id: string; candidateId: string }> }) {
  try {
    const { entity, id, candidateId } = await params;
    if (!isImageOwnerEntity(entity) || !validUuid(id) || !validUuid(candidateId)) throw new Error("Invalid image Candidate");
    const body = await request.json() as { action?: string; policyVersion?: string; evidenceUrl?: string; reason?: string };
    if (body.action !== "approve_rights" && body.action !== "revoke_rights") throw new Error("Unsupported action");
    const status = body.action === "approve_rights" ? "approved" : "needs_review";
    const result = await reviewCandidateRights(createSupabaseAdminClient(), entity, [candidateId], status, await currentAdminActorId(), { ownerId: id, evidenceUrl: body.evidenceUrl || null, reason: body.reason || "explicit_admin_review" }, body.policyVersion || IMAGE_MANAGEMENT_POLICY_VERSION);
    revalidatePath(`/admin/${entity}`);
    revalidatePath(`/admin/${entity}/${id}`);
    return NextResponse.json({ message: "Candidate Rights状態を更新しました。", ...result, candidate: { id: candidateId, rights_status: status } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Candidate Rights review failed" }, { status: 400 });
  }
}
